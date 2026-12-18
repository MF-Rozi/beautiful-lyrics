// NPM Packages
import { parse as parseYAML } from "npm:yaml@^2.4.0"

// Shared Types
import type {
	Lyrics as ProviderLyrics,
	LineVocal,
	SyllableMetadata,
	SyllableVocal,
	SyllableVocalSet
} from "@Universal/Types/Lyrics.ts"

// Spicetify Services
import { SpotifyRequestBuilder } from "../Session.ts"

// Types
export type TrackQueryMetadata = {
	trackId: string;
	title: string;
	artists: string[];
	album?: string;
	durationSeconds: number;
	coverArtUrl?: string;
}

export type LyricsFetchResult = {
	lyrics: (ProviderLyrics | undefined);
	cacheableMiss: boolean;
}

type LyricsPlusSyllable = {
	time: number;
	duration: number;
	text: string;
	isBackground?: boolean;
}

type LyricsPlusLine = {
	time: number;
	duration: number;
	text: string;
	syllabus?: LyricsPlusSyllable[];
	element?: {
		key?: string;
		singer?: string;
		isBackground?: boolean;
	};
}

type LyricsPlusAgent = {
	type?: string;
	name?: string;
	alias?: string;
}

type LyricsPlusResponse = {
	type?: "Word" | "Line" | string;
	metadata?: {
		agents?: Record<string, LyricsPlusAgent>;
	};
	lyrics?: LyricsPlusLine[];
}

type LrcLibRecord = {
	instrumental?: boolean;
	duration?: number;
	trackName?: string;
	artistName?: string;
	lyricsfile?: string | null;
	syncedLyrics?: string | null;
	plainLyrics?: string | null;
}

type LyricsFileWord = {
	text?: string;
	start_ms?: number;
	end_ms?: number;
}

type LyricsFileLine = {
	text?: string;
	start_ms?: number;
	end_ms?: number;
	words?: LyricsFileWord[];
}

type LyricsFileDocument = {
	lines?: LyricsFileLine[];
	plain?: string;
}

type SpotifyColorLyricsSyllable = {
	startTimeMs?: string;
	endTimeMs?: string;
	numChars?: number;
	words?: string;
}

type SpotifyColorLyricsLine = {
	startTimeMs?: string;
	endTimeMs?: string;
	words?: string;
	syllables?: SpotifyColorLyricsSyllable[];
}

type SpotifyColorLyricsResponse = {
	lyrics?: {
		syncType?: "LINE_SYNCED" | "UNSYNCED" | "SYLLABLE_SYNCED" | string;
		lines?: SpotifyColorLyricsLine[];
	};
}

// Constants
const RequestTimeoutMs = 8000
const TitleCleanupFilters = [
	/\s*(?:\-|\/)\s*(?:(?:Stereo|Mono)\s*)?Remastered(?:\s*\d+)?/i,
	/\s*\-\s*(?:Stereo|Mono)(?:\s*Version|\s*Mix)?/i,
	/\s*\(\s*(?:Stereo|Mono)(?:\s*Mix)?\s*\)/i,
	/\s*\((?:feat\.|ft\.|with)\s+[^)]+\)/i,
	/\s*\[(?:feat\.|ft\.|with)\s+[^\]]+\]/i
]
const CjkOnlyRegex = /^[\u3040-\u30ff\u3400-\u9fff\uf900-\ufaff]+$/
const ExplicitCreditHeaderRegex = /^(?:作词|作曲|编曲|混音|制作|词|曲|lyricist|composer|arranger|producer)\s*[:：]/i

// Helpers
const IsFiniteNumber = (value: unknown): value is number => (
	(typeof value === "number") && Number.isFinite(value)
)

const IsTransientHttpStatus = (status: number): boolean => (
	(status === 408) || (status === 425) || (status === 429) || (status >= 500)
)

const CleanTrackTitle = (title: string): string => {
	let cleaned = title.trim()
	for (const filter of TitleCleanupFilters) {
		cleaned = cleaned.replace(filter, "")
	}
	return (cleaned.trim() || title.trim())
}

const NormalizeMatchText = (text: string): string => (
	text
		.toLowerCase()
		.replace(/[^\p{L}\p{N}\s]+/gu, " ")
		.replace(/\s+/g, " ")
		.trim()
)

const ComputeTextSimilarity = (a: string, b: string): number => {
	const normA = NormalizeMatchText(a)
	const normB = NormalizeMatchText(b)
	if ((normA.length === 0) || (normB.length === 0)) {
		return 0
	}
	if (normA === normB) {
		return 1
	}
	if (normA.includes(normB) || normB.includes(normA)) {
		const ratio = (Math.min(normA.length, normB.length) / Math.max(normA.length, normB.length))
		return (0.7 + (0.3 * ratio))
	}
	const tokensA = new Set(normA.split(" "))
	const tokensB = new Set(normB.split(" "))
	let intersection = 0
	for (const token of tokensA) {
		if (tokensB.has(token)) {
			intersection += 1
		}
	}
	const union = (tokensA.size + tokensB.size - intersection)
	return (union > 0) ? (intersection / union) : 0
}

const ParsePlainLyrics = (plainText: string): (ProviderLyrics | undefined) => {
	const lines = plainText
		.split(/\r?\n/)
		.map(line => line.trim())
		.filter(line => line.length > 0)
		.map(Text => ({ Text }))

	if (lines.length === 0) {
		return undefined
	}

	return {
		Type: "Static",
		Lines: lines
	}
}

const RaceWithAbort = <T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> => {
	if (signal === undefined) {
		return promise
	}
	if (signal.aborted) {
		promise.catch(() => {})
		return Promise.reject(signal.reason ?? new Error("Aborted"))
	}
	return new Promise<T>((resolve, reject) => {
		const onAbort = () => {
			promise.catch(() => {})
			reject(signal.reason ?? new Error("Aborted"))
		}
		signal.addEventListener("abort", onAbort, { once: true })
		promise.then(
			value => {
				signal.removeEventListener("abort", onAbort)
				resolve(value)
			},
			error => {
				signal.removeEventListener("abort", onAbort)
				reject(error)
			}
		)
	})
}

const FetchJsonWithTimeout = async <T>(
	url: string,
	timeoutMs: number = RequestTimeoutMs,
	parentSignal?: AbortSignal
): Promise<{ status: number; data?: T; networkError?: boolean; aborted?: boolean }> => {
	if (parentSignal?.aborted) {
		return { status: 0, networkError: true, aborted: true }
	}

	const controller = new AbortController()
	const onParentAbort = () => controller.abort(parentSignal?.reason)
	if (parentSignal !== undefined) {
		parentSignal.addEventListener("abort", onParentAbort, { once: true })
	}
	const timer = setTimeout(() => controller.abort(new Error("Request timeout")), timeoutMs)
	try {
		const response = await fetch(url, { signal: controller.signal })
		if (!response.ok) {
			return IsTransientHttpStatus(response.status)
				? { status: response.status, networkError: true }
				: { status: response.status }
		}
		const text = await response.text()
		if (text.trim().length === 0) {
			return { status: response.status }
		}
		try {
			return { status: response.status, data: JSON.parse(text) as T }
		} catch (parseError) {
			console.warn("[BeautifulLyrics] Failed to parse JSON response from provider:", url, parseError)
			return { status: response.status, networkError: true }
		}
	} catch (_) {
		if (parentSignal?.aborted) {
			return { status: 0, networkError: true, aborted: true }
		}
		return { status: 0, networkError: true }
	} finally {
		clearTimeout(timer)
		if (parentSignal !== undefined) {
			parentSignal.removeEventListener("abort", onParentAbort)
		}
	}
}

const MapTimedTokensToSyllables = (
	tokens: Array<{ text: string; startMs: number; endMs: number }>
): SyllableMetadata[] => {
	const indexed: Array<{
		trimmed: string;
		startMs: number;
		endMs: number;
		hasTrailingSpace: boolean;
		hasLeadingSpace: boolean;
		hadSpaceAfter: boolean;
	}> = []

	for (const token of tokens) {
		if ((typeof token.text !== "string") || !IsFiniteNumber(token.startMs)) {
			continue
		}
		const trimmed = token.text.trim()
		if (trimmed.length === 0) {
			if ((indexed.length > 0) && /\s/.test(token.text)) {
				indexed[indexed.length - 1].hadSpaceAfter = true
			}
			continue
		}
		indexed.push({
			trimmed,
			startMs: token.startMs,
			endMs: IsFiniteNumber(token.endMs) ? token.endMs : (token.startMs + 1),
			hasTrailingSpace: /\s$/.test(token.text),
			hasLeadingSpace: /^\s/.test(token.text),
			hadSpaceAfter: false
		})
	}

	const hasWordBoundaryWhitespace = indexed.some(
		(token, index) => (index < (indexed.length - 1)) && (
			token.hasTrailingSpace || token.hadSpaceAfter || indexed[index + 1].hasLeadingSpace
		)
	)

	return indexed.map((token, index) => {
		const next = indexed[index + 1]
		const startTime = (token.startMs / 1000)
		const endTime = (Math.max(token.endMs, token.startMs + 1) / 1000)

		let isPartOfWord = false
		if (next !== undefined) {
			const separatedBySpace = (
				token.hasTrailingSpace
				|| token.hadSpaceAfter
				|| next.hasLeadingSpace
			)
			if (separatedBySpace) {
				isPartOfWord = false
			} else if (CjkOnlyRegex.test(token.trimmed) && CjkOnlyRegex.test(next.trimmed)) {
				// Avoid 0.3ch ::after gaps between adjacent CJK tokens in SyllableVocals/Lyrics.scss
				isPartOfWord = true
			} else if (hasWordBoundaryWhitespace) {
				// Explicit whitespace marks word boundaries elsewhere in the line
				isPartOfWord = true
			} else {
				// Trimmed word tokens without whitespace metadata keep word boundaries
				isPartOfWord = false
			}
		}

		return {
			Text: token.trimmed,
			StartTime: startTime,
			EndTime: endTime,
			IsPartOfWord: isPartOfWord
		}
	})
}

const BuildSyllableVocal = (syllables: SyllableMetadata[]): SyllableVocal => ({
	StartTime: syllables[0].StartTime,
	EndTime: syllables[syllables.length - 1].EndTime,
	Syllables: syllables
})

const JoinSyllablesToText = (syllables: SyllableMetadata[]): string => {
	let text = ""
	for (let index = 0; index < syllables.length; index += 1) {
		const syllable = syllables[index]
		text += syllable.Text
		if ((index < (syllables.length - 1)) && !syllable.IsPartOfWord) {
			text += " "
		}
	}
	return text
}

// Provider 1: LyricsPlus (Apple Music TTML syllable-level karaoke)
const IsGroupSinger = (
	singer: (string | undefined),
	agents?: Record<string, LyricsPlusAgent>
): boolean => {
	if (singer === undefined) {
		return false
	}
	const explicitType = agents?.[singer]?.type
	if (explicitType !== undefined) {
		return (explicitType === "group")
	}
	// Apple Music TTML commonly uses v1000/v2000 for group/chorus vocals when no explicit type is given
	return /^v\d{4,}$/.test(singer)
}

const DeterminePrimarySinger = (data: LyricsPlusResponse): string => {
	const agents = data.metadata?.agents
	if (agents !== undefined) {
		if ((agents.v1 !== undefined) && (agents.v1.type !== "group")) {
			return "v1"
		}
		for (const [key, agent] of Object.entries(agents)) {
			if (agent?.type !== "group") {
				return key
			}
		}
	}

	const firstLineSinger = data.lyrics?.find(
		line => (line.element?.singer !== undefined) && !IsGroupSinger(line.element.singer, agents)
	)?.element?.singer
	return (firstLineSinger ?? "v1")
}

const IsOppositeAlignedSinger = (
	singer: (string | undefined),
	primarySinger: string,
	agents?: Record<string, LyricsPlusAgent>
): boolean => {
	if ((singer === undefined) || (singer === primarySinger)) {
		return false
	}
	if (IsGroupSinger(singer, agents)) {
		return false
	}
	return true
}

const IsLyricsPlusMetadataLine = (line: LyricsPlusLine, index: number): boolean => {
	const time = line.time
	const duration = line.duration
	// Skip TTML metadata credit lines injected at t~0 with tiny duration
	if (
		(line.element?.key === "")
		&& IsFiniteNumber(duration) && (duration <= 100)
		&& IsFiniteNumber(time) && (time < 1000)
	) {
		return true
	}
	// Only skip unambiguous top credit headers, never generic "A - B" or "A / B" lyric lines
	if (
		(index <= 1)
		&& (line.element?.key === "")
		&& IsFiniteNumber(time) && (time < 15000)
		&& ExplicitCreditHeaderRegex.test((line.text ?? "").trim())
	) {
		return true
	}
	return false
}

const ParseLyricsPlusResponse = (
	data: LyricsPlusResponse,
	durationSeconds: number
): (ProviderLyrics | undefined) => {
	const rawLines = data.lyrics
	if (!Array.isArray(rawLines) || (rawLines.length === 0)) {
		return undefined
	}

	const primarySinger = DeterminePrimarySinger(data)
	const agents = data.metadata?.agents
	const safeDurationSeconds = IsFiniteNumber(durationSeconds) ? Math.max(0, durationSeconds) : 0

	if (data.type === "Word") {
		const content: SyllableVocalSet[] = []

		for (let index = 0; index < rawLines.length; index += 1) {
			const line = rawLines[index]
			if (!line || IsLyricsPlusMetadataLine(line, index)) {
				continue
			}

			const rawSyllabus = line.syllabus
			if (!Array.isArray(rawSyllabus) || (rawSyllabus.length === 0)) {
				continue
			}

			const leadTokens: Array<{ text: string; startMs: number; endMs: number }> = []
			const bgGroups: Array<Array<{ text: string; startMs: number; endMs: number }>> = []
			let currentBgTokens: Array<{ text: string; startMs: number; endMs: number }> = []

			for (const s of rawSyllabus) {
				if (!s || (typeof s.text !== "string") || !IsFiniteNumber(s.time)) {
					continue
				}
				const safeDuration = IsFiniteNumber(s.duration) ? Math.max(s.duration, 1) : 1
				const token = {
					text: s.text,
					startMs: s.time,
					endMs: (s.time + safeDuration)
				}

				if (s.isBackground === true) {
					currentBgTokens.push(token)
				} else if (token.text.trim().length === 0) {
					// Keep whitespace inside an active background span without splitting it prematurely
					if (currentBgTokens.length > 0) {
						currentBgTokens.push(token)
					} else {
						leadTokens.push(token)
					}
				} else {
					if (currentBgTokens.length > 0) {
						bgGroups.push(currentBgTokens)
						currentBgTokens = []
					}
					leadTokens.push(token)
				}
			}
			if (currentBgTokens.length > 0) {
				bgGroups.push(currentBgTokens)
			}

			let leadSyllables = MapTimedTokensToSyllables(leadTokens)
			let bgVocals = bgGroups
				.map(group => MapTimedTokensToSyllables(group))
				.filter(syllables => syllables.length > 0)
				.map(syllables => BuildSyllableVocal(syllables))

			if ((leadSyllables.length === 0) && (bgVocals.length > 0)) {
				leadSyllables = bgVocals[0].Syllables
				bgVocals = bgVocals.slice(1)
			}
			if (leadSyllables.length === 0) {
				continue
			}

			const vocalSet: SyllableVocalSet = {
				Type: "Vocal",
				OppositeAligned: IsOppositeAlignedSinger(line.element?.singer, primarySinger, agents),
				Lead: BuildSyllableVocal(leadSyllables)
			}
			if (bgVocals.length > 0) {
				vocalSet.Background = bgVocals
			}
			content.push(vocalSet)
		}

		if (content.length === 0) {
			return undefined
		}

		const startTime = Math.min(...content.map(v => Math.min(v.Lead.StartTime, ...(v.Background?.map(b => b.StartTime) ?? [Infinity]))))
		const endTime = Math.max(...content.map(v => Math.max(v.Lead.EndTime, ...(v.Background?.map(b => b.EndTime) ?? [0]))))
		return {
			Type: "Syllable",
			StartTime: startTime,
			EndTime: endTime,
			Content: content
		}
	}

	// Line-synced fallback from LyricsPlus
	const keptLines: Array<{
		text: string;
		startTime: number;
		durationMs: number;
		singer: (string | undefined);
	}> = []
	for (let index = 0; index < rawLines.length; index += 1) {
		const line = rawLines[index]
		if (!line || IsLyricsPlusMetadataLine(line, index)) {
			continue
		}
		const text = (line.text ?? "").trim()
		if ((text.length === 0) || !IsFiniteNumber(line.time)) {
			continue
		}

		keptLines.push({
			text,
			startTime: (line.time / 1000),
			durationMs: (IsFiniteNumber(line.duration) && (line.duration > 0)) ? line.duration : 0,
			singer: line.element?.singer
		})
	}

	if (keptLines.length === 0) {
		return undefined
	}

	const content: LineVocal[] = keptLines.map((line, index) => {
		const nextLine = keptLines[index + 1]
		const endTime = (
			(line.durationMs > 0) ? (line.startTime + (line.durationMs / 1000))
			: ((nextLine !== undefined) && (nextLine.startTime > line.startTime)) ? nextLine.startTime
			: Math.max(safeDurationSeconds, line.startTime + 2)
		)

		return {
			Type: "Vocal",
			Text: line.text,
			StartTime: line.startTime,
			EndTime: Math.max(endTime, line.startTime + 0.05),
			OppositeAligned: IsOppositeAlignedSinger(line.singer, primarySinger, agents)
		}
	})

	return {
		Type: "Line",
		StartTime: content[0].StartTime,
		EndTime: content[content.length - 1].EndTime,
		Content: content
	}
}

const FetchFromLyricsPlus = async (
	query: TrackQueryMetadata,
	signal?: AbortSignal
): Promise<{ lyrics?: ProviderLyrics; networkError?: boolean; aborted?: boolean }> => {
	const cleanTitle = CleanTrackTitle(query.title)
	const artists = query.artists.map(a => a.trim()).filter(a => a.length > 0)
	if ((cleanTitle.length === 0) || (artists.length === 0)) {
		return {}
	}

	const artistCandidates = (
		(artists.length > 1) ? [artists.join(", "), artists[0]]
		: [artists[0]]
	)

	let hadNetworkError = false
	for (const artistQuery of artistCandidates) {
		if (signal?.aborted) {
			return { networkError: true, aborted: true }
		}
		const params = new URLSearchParams({
			title: cleanTitle,
			artist: artistQuery,
			duration: Math.round(query.durationSeconds).toString()
		})
		if ((query.album !== undefined) && (query.album.trim().length > 0)) {
			params.set("album", query.album.trim())
		}

		const response = await FetchJsonWithTimeout<LyricsPlusResponse>(
			`https://lyricsplus.binimum.org/v2/lyrics/get?${params.toString()}`,
			6000,
			signal
		)
		if (response.aborted) {
			return { networkError: true, aborted: true }
		}
		if (response.networkError) {
			hadNetworkError = true
			continue
		}
		if (response.data !== undefined) {
			const parsed = ParseLyricsPlusResponse(response.data, query.durationSeconds)
			if (parsed !== undefined) {
				return { lyrics: parsed }
			}
		}
	}

	return hadNetworkError ? { networkError: true } : {}
}

// Provider 2: LRCLIB (word-synced YAML lyricsfile -> LRC syncedLyrics -> plainLyrics)
const ParseLrcText = (lrc: string, durationSeconds: number): (ProviderLyrics | undefined) => {
	const safeDurationSeconds = IsFiniteNumber(durationSeconds) ? Math.max(0, durationSeconds) : 0
	let offsetSeconds = 0
	const offsetMatch = lrc.match(/\[offset:\s*([+-]?\d+)\s*\]/i)
	if (offsetMatch !== null) {
		const offsetMs = Number(offsetMatch[1])
		if (Number.isFinite(offsetMs)) {
			// Per LRC spec, positive [offset:+500] shifts timestamps 500ms earlier
			offsetSeconds = -(offsetMs / 1000)
		}
	}

	const entries: Array<{ time: number; text: string }> = []
	const timestampRegex = /\[(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?\]/g
	const inlineTimestampRegex = /<\d{1,3}:\d{2}(?:[.:]\d{1,3})?>/g

	for (const rawLine of lrc.split(/\r?\n/)) {
		const timestamps: number[] = []
		let match: RegExpExecArray | null
		timestampRegex.lastIndex = 0

		while ((match = timestampRegex.exec(rawLine)) !== null) {
			const minutes = Number(match[1])
			const seconds = Number(match[2])
			const fractionRaw = match[3]
			const fraction = (
				(fractionRaw === undefined) ? 0
				: (Number(fractionRaw) / Math.pow(10, fractionRaw.length))
			)
			const totalSeconds = Math.max(0, (minutes * 60) + seconds + fraction + offsetSeconds)
			timestamps.push(totalSeconds)
		}

		if (timestamps.length === 0) {
			continue
		}

		const text = rawLine
			.replace(timestampRegex, "")
			.replace(inlineTimestampRegex, "")
			.replace(/[ \t]{2,}/g, " ")
			.trim()
		for (const time of timestamps) {
			entries.push({ time, text })
		}
	}

	if (entries.length === 0) {
		return undefined
	}

	entries.sort((a, b) => a.time - b.time)

	const content: LineVocal[] = []
	for (let index = 0; index < entries.length; index += 1) {
		const entry = entries[index]
		if (entry.text.length === 0) {
			continue
		}

		const nextEntry = entries.slice(index + 1).find(candidate => candidate.time > entry.time)
		const endTime = (
			(nextEntry !== undefined) ? Math.max(nextEntry.time, entry.time + 0.05)
			: Math.max(safeDurationSeconds, entry.time + 2)
		)

		content.push({
			Type: "Vocal",
			Text: entry.text,
			StartTime: entry.time,
			EndTime: endTime,
			OppositeAligned: false
		})
	}

	if (content.length === 0) {
		return undefined
	}

	return {
		Type: "Line",
		StartTime: content[0].StartTime,
		EndTime: content[content.length - 1].EndTime,
		Content: content
	}
}

const ParseLyricsFileYaml = (
	yamlText: string,
	durationSeconds: number
): (ProviderLyrics | undefined) => {
	const safeDurationSeconds = IsFiniteNumber(durationSeconds) ? Math.max(0, durationSeconds) : 0
	let parsed: LyricsFileDocument | null
	try {
		parsed = parseYAML(yamlText) as LyricsFileDocument | null
	} catch (_) {
		return undefined
	}

	const rawLines = Array.isArray(parsed?.lines) ? parsed.lines : []
	if (rawLines.length > 0) {
		// Inspect every line so we preserve line-only lines instead of silently dropping them in word mode
		let hasWordTimedLine = false
		let hasLineOnlyLine = false
		const extractedLines: Array<{
			syllables?: SyllableMetadata[];
			text: string;
			startMs?: number;
			endMs?: number;
		}> = []

		for (const line of rawLines) {
			if (!line || (typeof line !== "object")) {
				continue
			}

			let syllables: SyllableMetadata[] | undefined
			if (Array.isArray(line.words) && (line.words.length > 0)) {
				const tokens = line.words
					.filter(w => w && (typeof w.text === "string") && IsFiniteNumber(w.start_ms))
					.map(w => ({
						text: w.text!,
						startMs: w.start_ms!,
						endMs: IsFiniteNumber(w.end_ms) ? w.end_ms : (w.start_ms! + 100)
					}))
				const mapped = MapTimedTokensToSyllables(tokens)
				if (mapped.length > 0) {
					syllables = mapped
				}
			}

			const rawText = (typeof line.text === "string") ? line.text.trim() : ""
			if (syllables !== undefined) {
				hasWordTimedLine = true
				const startMs = IsFiniteNumber(line.start_ms)
					? line.start_ms
					: Math.round(syllables[0].StartTime * 1000)
				const endMs = IsFiniteNumber(line.end_ms)
					? line.end_ms
					: Math.round(syllables[syllables.length - 1].EndTime * 1000)
				extractedLines.push({
					syllables,
					text: (rawText.length > 0) ? rawText : JoinSyllablesToText(syllables),
					startMs,
					endMs
				})
			} else if (rawText.length > 0) {
				const startMs = IsFiniteNumber(line.start_ms) ? line.start_ms : undefined
				const endMs = IsFiniteNumber(line.end_ms) ? line.end_ms : undefined
				if (startMs !== undefined) {
					hasLineOnlyLine = true
				}
				extractedLines.push({
					text: rawText,
					startMs,
					endMs
				})
			}
		}

		// Only return Syllable mode when every timed line actually has word timings (never drop line-only lyrics)
		if (hasWordTimedLine && !hasLineOnlyLine) {
			const content: SyllableVocalSet[] = extractedLines
				.filter(line => line.syllables !== undefined)
				.map(line => ({
					Type: "Vocal" as const,
					OppositeAligned: false,
					Lead: BuildSyllableVocal(line.syllables!)
				}))

			if (content.length > 0) {
				return {
					Type: "Syllable",
					StartTime: content[0].Lead.StartTime,
					EndTime: Math.max(...content.map(v => v.Lead.EndTime)),
					Content: content
				}
			}
		}

		// Line-synced fallback (also handles mixed word + line-only YAML without dropping any lines)
		const timedLines = extractedLines.filter(
			(line): line is { syllables?: SyllableMetadata[]; text: string; startMs: number; endMs?: number } => (
				(line.text.length > 0) && IsFiniteNumber(line.startMs)
			)
		)
		if (timedLines.length > 0) {
			const lineVocals: LineVocal[] = timedLines.map((line, index) => {
				const nextLine = timedLines[index + 1]
				const startTime = (line.startMs / 1000)
				const endTime = (
					(IsFiniteNumber(line.endMs) && (line.endMs > line.startMs)) ? (line.endMs / 1000)
					: ((nextLine !== undefined) && (nextLine.startMs > line.startMs)) ? (nextLine.startMs / 1000)
					: Math.max(safeDurationSeconds, startTime + 2)
				)
				return {
					Type: "Vocal",
					Text: line.text,
					StartTime: startTime,
					EndTime: Math.max(endTime, startTime + 0.05),
					OppositeAligned: false
				}
			})

			return {
				Type: "Line",
				StartTime: lineVocals[0].StartTime,
				EndTime: lineVocals[lineVocals.length - 1].EndTime,
				Content: lineVocals
			}
		}

		// Untimed text lines fallback when lines exist but timestamps are unusable
		const staticFromLines = extractedLines
			.map(line => line.text.trim())
			.filter(text => text.length > 0)
			.map(Text => ({ Text }))
		if (staticFromLines.length > 0) {
			return {
				Type: "Static",
				Lines: staticFromLines
			}
		}
	}

	if ((typeof parsed?.plain === "string") && (parsed.plain.trim().length > 0)) {
		return ParsePlainLyrics(parsed.plain)
	}

	return undefined
}

const ParseLrcLibRecord = (
	record: LrcLibRecord,
	durationSeconds: number
): (ProviderLyrics | undefined) => {
	if (record.instrumental === true) {
		return undefined
	}

	if ((typeof record.lyricsfile === "string") && (record.lyricsfile.trim().length > 0)) {
		const yamlLyrics = ParseLyricsFileYaml(record.lyricsfile, durationSeconds)
		if (yamlLyrics !== undefined) {
			return yamlLyrics
		}
	}

	if ((typeof record.syncedLyrics === "string") && (record.syncedLyrics.trim().length > 0)) {
		const synced = ParseLrcText(record.syncedLyrics, durationSeconds)
		if (synced !== undefined) {
			return synced
		}
	}

	if ((typeof record.plainLyrics === "string") && (record.plainLyrics.trim().length > 0)) {
		return ParsePlainLyrics(record.plainLyrics)
	}

	return undefined
}

const RankLrcLibSearchMatches = (
	records: LrcLibRecord[],
	query: TrackQueryMetadata
): LrcLibRecord[] => {
	const durationSeconds = query.durationSeconds
	const cleanQueryTitle = CleanTrackTitle(query.title ?? "")
	const queryArtists = (query.artists ?? []).map(a => a.trim()).filter(a => a.length > 0)
	const joinedArtists = queryArtists.join(" ")

	const candidates = records.filter(
		record => (
			(record !== null)
			&& (typeof record === "object")
			&& (record.instrumental !== true)
			&& (
				!IsFiniteNumber(record.duration)
				|| (Math.abs(record.duration - durationSeconds) <= 6)
			)
			&& Boolean(record.lyricsfile || record.syncedLyrics || record.plainLyrics)
		)
	)
	if (candidates.length === 0) {
		return []
	}

	const ScoreRecord = (record: LrcLibRecord): number => {
		const titleSimilarity = (
			(typeof record.trackName === "string")
			? Math.max(
				ComputeTextSimilarity(cleanQueryTitle, CleanTrackTitle(record.trackName)),
				ComputeTextSimilarity(query.title ?? "", record.trackName)
			)
			: 0
		)
		const artistSimilarity = (
			(typeof record.artistName === "string")
			? Math.max(
				ComputeTextSimilarity(joinedArtists, record.artistName),
				...queryArtists.map(artist => ComputeTextSimilarity(artist, record.artistName!)),
				0
			)
			: 0
		)
		const typeBonus = (
			record.lyricsfile ? 40
			: record.syncedLyrics ? 25
			: 10
		)
		const durationPenalty = (
			IsFiniteNumber(record.duration)
			? (Math.abs(record.duration - durationSeconds) * 5)
			: 20
		)
		return (
			(titleSimilarity * 200)
			+ (artistSimilarity * 150)
			+ typeBonus
			- durationPenalty
		)
	}

	return candidates.sort((a, b) => ScoreRecord(b) - ScoreRecord(a))
}

const FetchFromLrcLib = async (
	query: TrackQueryMetadata,
	signal?: AbortSignal
): Promise<{ lyrics?: ProviderLyrics; instrumental?: boolean; networkError?: boolean; aborted?: boolean }> => {
	const cleanTitle = CleanTrackTitle(query.title)
	const primaryArtist = (query.artists[0] ?? "").trim()
	if ((cleanTitle.length === 0) || (primaryArtist.length === 0)) {
		return {}
	}
	if (signal?.aborted) {
		return { networkError: true, aborted: true }
	}

	const getParams = new URLSearchParams({
		artist_name: primaryArtist,
		track_name: cleanTitle,
		duration: Math.round(query.durationSeconds).toString()
	})
	if ((query.album !== undefined) && (query.album.trim().length > 0)) {
		getParams.set("album_name", query.album.trim())
	}

	let hadNetworkError = false
	const exactResponse = await FetchJsonWithTimeout<LrcLibRecord>(
		`https://lrclib.net/api/get?${getParams.toString()}`,
		RequestTimeoutMs,
		signal
	)
	if (exactResponse.aborted) {
		return { networkError: true, aborted: true }
	}
	if (exactResponse.networkError) {
		hadNetworkError = true
	} else if (exactResponse.data !== undefined) {
		if (exactResponse.data.instrumental === true) {
			return { instrumental: true }
		}
		const parsed = ParseLrcLibRecord(exactResponse.data, query.durationSeconds)
		if (parsed !== undefined) {
			return { lyrics: parsed }
		}
	}

	if (signal?.aborted) {
		return { networkError: true, aborted: true }
	}

	// Fallback to LRCLIB search if exact match missed (e.g. album name mismatch)
	const searchParams = new URLSearchParams({
		track_name: cleanTitle,
		artist_name: primaryArtist
	})
	const searchResponse = await FetchJsonWithTimeout<LrcLibRecord[]>(
		`https://lrclib.net/api/search?${searchParams.toString()}`,
		RequestTimeoutMs,
		signal
	)
	if (searchResponse.aborted) {
		return { networkError: true, aborted: true }
	}
	if (searchResponse.networkError) {
		hadNetworkError = true
	} else if (Array.isArray(searchResponse.data)) {
		const ranked = RankLrcLibSearchMatches(searchResponse.data, query)
		for (const candidate of ranked) {
			const parsed = ParseLrcLibRecord(candidate, query.durationSeconds)
			if (parsed !== undefined) {
				return { lyrics: parsed }
			}
		}
	}

	return hadNetworkError ? { networkError: true } : {}
}

// Provider 3: Spotify native color-lyrics fallback
const NormalizeSpotifyCoverArtUrl = (rawUrl: string | undefined): (string | undefined) => {
	if (rawUrl === undefined) {
		return undefined
	}
	const trimmed = rawUrl.trim()
	if (trimmed.length === 0) {
		return undefined
	}
	if (trimmed.startsWith("spotify:image:")) {
		const hash = trimmed.slice("spotify:image:".length)
		return (hash.length > 0) ? `https://i.scdn.co/image/${hash}` : undefined
	}
	return trimmed
}

const ParseSpotifyLineSyncedLyrics = (
	lines: SpotifyColorLyricsLine[],
	durationSeconds: number
): (ProviderLyrics | undefined) => {
	const safeDurationSeconds = IsFiniteNumber(durationSeconds) ? Math.max(0, durationSeconds) : 0
	const keptLines: Array<{ text: string; startMs: number; endMs: number }> = []
	for (const line of lines) {
		const text = (line.words ?? "").trim()
		if (text.length === 0) {
			continue
		}
		const startMs = Number(line.startTimeMs ?? NaN)
		if (!Number.isFinite(startMs) || (startMs < 0)) {
			continue
		}
		const endMs = Number(line.endTimeMs ?? NaN)
		keptLines.push({
			text,
			startMs,
			endMs: Number.isFinite(endMs) ? endMs : 0
		})
	}

	if (keptLines.length === 0) {
		return undefined
	}

	const content: LineVocal[] = keptLines.map((line, index) => {
		const startTime = (line.startMs / 1000)
		// Guard against trailing "0" sentinel or non-increasing next-line timestamps
		const nextLine = keptLines.slice(index + 1).find(candidate => candidate.startMs > line.startMs)
		const endTime = (
			(line.endMs > line.startMs) ? (line.endMs / 1000)
			: (nextLine !== undefined) ? (nextLine.startMs / 1000)
			: Math.max(safeDurationSeconds, startTime + 2)
		)

		return {
			Type: "Vocal",
			Text: line.text,
			StartTime: startTime,
			EndTime: Math.max(endTime, startTime + 0.05),
			OppositeAligned: false
		}
	})

	return {
		Type: "Line",
		StartTime: content[0].StartTime,
		EndTime: content[content.length - 1].EndTime,
		Content: content
	}
}

const ParseSpotifySyllableSyncedLyrics = (
	lines: SpotifyColorLyricsLine[]
): (ProviderLyrics | undefined) => {
	const content: SyllableVocalSet[] = []
	for (const line of lines) {
		if (!Array.isArray(line.syllables) || (line.syllables.length === 0)) {
			return undefined
		}
		const rawWords = (line.words ?? "")
		if (rawWords.trim().length === 0) {
			continue
		}

		const tokens: Array<{ text: string; startMs: number; endMs: number }> = []
		let cursor = 0
		for (const syllable of line.syllables) {
			const startMs = Number(syllable.startTimeMs ?? NaN)
			const endMs = Number(syllable.endTimeMs ?? NaN)
			if (!Number.isFinite(startMs) || (startMs < 0)) {
				continue
			}

			let text = ""
			if (typeof syllable.words === "string") {
				text = syllable.words
			} else if (IsFiniteNumber(syllable.numChars) && (syllable.numChars > 0)) {
				text = rawWords.slice(cursor, cursor + syllable.numChars)
				cursor += syllable.numChars
			}

			if (text.length === 0) {
				continue
			}
			tokens.push({
				text,
				startMs,
				endMs: (Number.isFinite(endMs) && (endMs > startMs)) ? endMs : (startMs + 100)
			})
		}

		const syllables = MapTimedTokensToSyllables(tokens)
		if (syllables.length === 0) {
			return undefined
		}

		content.push({
			Type: "Vocal",
			OppositeAligned: false,
			Lead: BuildSyllableVocal(syllables)
		})
	}

	if (content.length === 0) {
		return undefined
	}

	return {
		Type: "Syllable",
		StartTime: content[0].Lead.StartTime,
		EndTime: Math.max(...content.map(v => v.Lead.EndTime)),
		Content: content
	}
}

const ParseSpotifyColorLyricsResponse = (
	body: SpotifyColorLyricsResponse | undefined,
	durationSeconds: number
): { lyrics?: ProviderLyrics } => {
	const lines = body?.lyrics?.lines
	if (!Array.isArray(lines) || (lines.length === 0)) {
		return {}
	}

	const syncType = body?.lyrics?.syncType
	if (syncType === "SYLLABLE_SYNCED") {
		const syllableLyrics = ParseSpotifySyllableSyncedLyrics(lines)
		if (syllableLyrics !== undefined) {
			return { lyrics: syllableLyrics }
		}
		const lineFallback = ParseSpotifyLineSyncedLyrics(lines, durationSeconds)
		if (lineFallback !== undefined) {
			return { lyrics: lineFallback }
		}
	}

	if (syncType === "LINE_SYNCED") {
		const lineLyrics = ParseSpotifyLineSyncedLyrics(lines, durationSeconds)
		if (lineLyrics !== undefined) {
			return { lyrics: lineLyrics }
		}
		return {}
	}

	const staticLines = lines
		.map(line => (line.words ?? "").trim())
		.filter(text => text.length > 0)
		.map(Text => ({ Text }))

	if (staticLines.length === 0) {
		return {}
	}

	return {
		lyrics: {
			Type: "Static",
			Lines: staticLines
		}
	}
}

const FetchFromSpotifyColorLyrics = async (
	query: TrackQueryMetadata,
	signal?: AbortSignal
): Promise<{ lyrics?: ProviderLyrics; networkError?: boolean; parseError?: boolean; aborted?: boolean }> => {
	if (signal?.aborted) {
		return { networkError: true, aborted: true }
	}

	let response: { ok: boolean; status: number; body?: SpotifyColorLyricsResponse }
	try {
		const normalizedCoverArt = NormalizeSpotifyCoverArtUrl(query.coverArtUrl)
		const path = (
			(normalizedCoverArt !== undefined)
			? `/track/${encodeURIComponent(query.trackId)}/image/${encodeURIComponent(normalizedCoverArt)}`
			: `/track/${encodeURIComponent(query.trackId)}`
		)

		const sendPromise = (
			SpotifyRequestBuilder.build()
			.withHost("https://spclient.wg.spotify.com/color-lyrics/v2")
			.withPath(path)
			.withQueryParameters({ format: "json", vocalRemoval: false })
			.withEndpointIdentifier("/track/{trackId}")
			.send() as Promise<{ ok: boolean; status: number; body?: SpotifyColorLyricsResponse }>
		)

		response = await RaceWithAbort(sendPromise, signal)
	} catch (_) {
		if (signal?.aborted) {
			return { networkError: true, aborted: true }
		}
		return { networkError: true }
	}

	if (!response?.ok) {
		if ((response === undefined) || (response.status === 0) || IsTransientHttpStatus(response.status)) {
			return { networkError: true }
		}
		return {}
	}

	try {
		return ParseSpotifyColorLyricsResponse(response.body, query.durationSeconds)
	} catch (error) {
		console.error("[BeautifulLyrics] Failed to parse Spotify color-lyrics response:", error)
		return { parseError: true }
	}
}

// Public Multi-Provider Fetcher
export const FetchLyricsForTrack = async (
	query: TrackQueryMetadata,
	signal?: AbortSignal
): Promise<LyricsFetchResult> => {
	if (signal?.aborted) {
		return { lyrics: undefined, cacheableMiss: false }
	}

	const cleanTitle = CleanTrackTitle(query.title ?? "")
	const hasArtists = Array.isArray(query.artists) && query.artists.some(artist => artist.trim().length > 0)
	if ((cleanTitle.length === 0) || !hasArtists) {
		return { lyrics: undefined, cacheableMiss: false }
	}

	let hadNonCacheableFailure = false

	// 1. LyricsPlus (Apple Music TTML syllable-level karaoke)
	const lyricsPlusResult = await FetchFromLyricsPlus(query, signal)
	if (signal?.aborted || lyricsPlusResult.aborted) {
		return { lyrics: undefined, cacheableMiss: false }
	}
	if (lyricsPlusResult.lyrics !== undefined) {
		return { lyrics: lyricsPlusResult.lyrics, cacheableMiss: false }
	}
	if (lyricsPlusResult.networkError) {
		hadNonCacheableFailure = true
	}

	// 2. LRCLIB (word-synced YAML -> LRC -> plain)
	const lrcLibResult = await FetchFromLrcLib(query, signal)
	if (signal?.aborted || lrcLibResult.aborted) {
		return { lyrics: undefined, cacheableMiss: false }
	}
	if (lrcLibResult.lyrics !== undefined) {
		return { lyrics: lrcLibResult.lyrics, cacheableMiss: false }
	}
	if (lrcLibResult.networkError) {
		hadNonCacheableFailure = true
	}

	// 3. Spotify color-lyrics fallback (still attempted even when LRCLIB reports instrumental)
	const spotifyResult = await FetchFromSpotifyColorLyrics(query, signal)
	if (signal?.aborted || spotifyResult.aborted) {
		return { lyrics: undefined, cacheableMiss: false }
	}
	if (spotifyResult.lyrics !== undefined) {
		return { lyrics: spotifyResult.lyrics, cacheableMiss: false }
	}
	if (spotifyResult.networkError || spotifyResult.parseError) {
		hadNonCacheableFailure = true
	}

	return {
		lyrics: undefined,
		cacheableMiss: !hadNonCacheableFailure
	}
}
