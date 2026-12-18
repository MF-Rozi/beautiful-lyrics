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
}

type SpotifyColorLyricsResponse = {
	lyrics?: {
		syncType?: "LINE_SYNCED" | "UNSYNCED" | "SYLLABLE_SYNCED" | string;
		lines?: Array<{
			startTimeMs?: string;
			endTimeMs?: string;
			words?: string;
		}>;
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

// Helpers
const CleanTrackTitle = (title: string): string => {
	let cleaned = title.trim()
	for (const filter of TitleCleanupFilters) {
		cleaned = cleaned.replace(filter, "")
	}
	return (cleaned.trim() || title.trim())
}

const FetchJsonWithTimeout = async <T>(
	url: string,
	timeoutMs: number = RequestTimeoutMs
): Promise<{ status: number; data?: T; networkError?: boolean }> => {
	const controller = new AbortController()
	const timer = setTimeout(() => controller.abort(), timeoutMs)
	try {
		const response = await fetch(url, { signal: controller.signal })
		if (!response.ok) {
			return { status: response.status }
		}
		const text = await response.text()
		if (text.trim().length === 0) {
			return { status: response.status }
		}
		return { status: response.status, data: JSON.parse(text) as T }
	} catch (_) {
		return { status: 0, networkError: true }
	} finally {
		clearTimeout(timer)
	}
}

const MapTimedTokensToSyllables = (
	tokens: Array<{ text: string; startMs: number; endMs: number }>
): SyllableMetadata[] => {
	const nonEmpty = tokens.filter(token => token.text.trim().length > 0)
	return nonEmpty.map((token, index) => {
		const trimmed = token.text.trim()
		const hasTrailingSpace = /\s$/.test(token.text)
		const isLast = (index === (nonEmpty.length - 1))
		const isCjkToken = CjkOnlyRegex.test(trimmed)
		const startTime = (token.startMs / 1000)
		const endTime = (Math.max(token.endMs, token.startMs + 1) / 1000)

		return {
			Text: trimmed,
			StartTime: startTime,
			EndTime: endTime,
			IsPartOfWord: (!hasTrailingSpace && !isLast && !isCjkToken)
		}
	})
}

const BuildSyllableVocal = (syllables: SyllableMetadata[]): SyllableVocal => ({
	StartTime: syllables[0].StartTime,
	EndTime: syllables[syllables.length - 1].EndTime,
	Syllables: syllables
})

// Provider 1: LyricsPlus (Apple Music TTML syllable-level karaoke)
const DeterminePrimarySinger = (data: LyricsPlusResponse): string => {
	const agents = data.metadata?.agents
	if (agents !== undefined) {
		if (agents.v1 !== undefined) {
			return "v1"
		}
		for (const [key, agent] of Object.entries(agents)) {
			if (agent.type !== "group") {
				return key
			}
		}
	}

	const firstLineSinger = data.lyrics?.find(
		line => (line.element?.singer !== undefined) && (line.element.singer !== "v1000")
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
	if (agents?.[singer]?.type === "group") {
		return false
	}
	// Apple Music TTML commonly uses v1000/v2000 for group/chorus vocals
	if (/^v\d{4,}$/.test(singer)) {
		return false
	}
	return true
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

	if (data.type === "Word") {
		const content: SyllableVocalSet[] = []

		for (let index = 0; index < rawLines.length; index += 1) {
			const line = rawLines[index]
			// Skip TTML metadata credit lines injected at t~0 with tiny duration
			if ((line.element?.key === "") && (line.duration <= 100) && (line.time < 1000)) {
				continue
			}
			// Skip QQ Music title/artist/composer header banners at the top
			if ((index <= 1) && (line.element?.key === "") && (line.time < 15000) && (/\s-\s|\//.test(line.text ?? ""))) {
				continue
			}

			const rawSyllabus = line.syllabus
			if (!Array.isArray(rawSyllabus) || (rawSyllabus.length === 0)) {
				continue
			}

			const leadTokens = rawSyllabus
				.filter(s => !s.isBackground)
				.map(s => ({ text: s.text, startMs: s.time, endMs: (s.time + Math.max(s.duration, 1)) }))
			const bgTokens = rawSyllabus
				.filter(s => s.isBackground === true)
				.map(s => ({ text: s.text, startMs: s.time, endMs: (s.time + Math.max(s.duration, 1)) }))

			let leadSyllables = MapTimedTokensToSyllables(leadTokens)
			let bgSyllables = MapTimedTokensToSyllables(bgTokens)

			if ((leadSyllables.length === 0) && (bgSyllables.length > 0)) {
				leadSyllables = bgSyllables
				bgSyllables = []
			}
			if (leadSyllables.length === 0) {
				continue
			}

			const vocalSet: SyllableVocalSet = {
				Type: "Vocal",
				OppositeAligned: IsOppositeAlignedSinger(line.element?.singer, primarySinger, agents),
				Lead: BuildSyllableVocal(leadSyllables)
			}
			if (bgSyllables.length > 0) {
				vocalSet.Background = [BuildSyllableVocal(bgSyllables)]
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
	const content: LineVocal[] = []
	for (let index = 0; index < rawLines.length; index += 1) {
		const line = rawLines[index]
		const text = (line.text ?? "").trim()
		if (text.length === 0) {
			continue
		}
		if ((line.element?.key === "") && (line.duration <= 100) && (line.time < 1000)) {
			continue
		}

		const startTime = (line.time / 1000)
		const nextLine = rawLines[index + 1]
		const endTime = (
			(line.duration > 0) ? ((line.time + line.duration) / 1000)
			: (nextLine !== undefined) ? (nextLine.time / 1000)
			: Math.max(durationSeconds, startTime + 2)
		)

		content.push({
			Type: "Vocal",
			Text: text,
			StartTime: startTime,
			EndTime: Math.max(endTime, startTime + 0.05),
			OppositeAligned: IsOppositeAlignedSinger(line.element?.singer, primarySinger, agents)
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

const FetchFromLyricsPlus = async (
	query: TrackQueryMetadata
): Promise<{ lyrics?: ProviderLyrics; networkError?: boolean }> => {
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
			6000
		)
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
	let offsetSeconds = 0
	const offsetMatch = lrc.match(/\[offset:\s*([+-]?\d+)\s*\]/i)
	if (offsetMatch !== null) {
		offsetSeconds = (Number(offsetMatch[1]) / 1000)
	}

	const entries: Array<{ time: number; text: string }> = []
	const timestampRegex = /\[(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?\]/g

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

		const text = rawLine.replace(timestampRegex, "").trim()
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

		const nextEntry = entries[index + 1]
		const endTime = (
			(nextEntry !== undefined) ? Math.max(nextEntry.time, entry.time + 0.05)
			: Math.max(durationSeconds, entry.time + 2)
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
	let parsed: LyricsFileDocument | null
	try {
		parsed = parseYAML(yamlText) as LyricsFileDocument | null
	} catch (_) {
		return undefined
	}

	if (!Array.isArray(parsed?.lines) || (parsed.lines.length === 0)) {
		return undefined
	}

	const hasWordTiming = parsed.lines.some(line => Array.isArray(line.words) && (line.words.length > 0))
	if (hasWordTiming) {
		const content: SyllableVocalSet[] = []
		for (const line of parsed.lines) {
			if (!Array.isArray(line.words) || (line.words.length === 0)) {
				continue
			}

			const tokens = line.words
				.filter(w => (typeof w.text === "string") && (typeof w.start_ms === "number"))
				.map(w => ({
					text: w.text!,
					startMs: w.start_ms!,
					endMs: (typeof w.end_ms === "number") ? w.end_ms : (w.start_ms! + 100)
				}))

			const syllables = MapTimedTokensToSyllables(tokens)
			if (syllables.length === 0) {
				continue
			}

			content.push({
				Type: "Vocal",
				OppositeAligned: false,
				Lead: BuildSyllableVocal(syllables)
			})
		}

		if (content.length > 0) {
			return {
				Type: "Syllable",
				StartTime: content[0].Lead.StartTime,
				EndTime: Math.max(...content.map(v => v.Lead.EndTime)),
				Content: content
			}
		}
	}

	// Fallback if YAML lines only contain line timestamps
	const lineVocals: LineVocal[] = []
	for (let index = 0; index < parsed.lines.length; index += 1) {
		const line = parsed.lines[index]
		const text = (line.text ?? "").trim()
		if ((text.length === 0) || (typeof line.start_ms !== "number")) {
			continue
		}
		const nextLine = parsed.lines[index + 1]
		const startTime = (line.start_ms / 1000)
		const endTime = (
			(typeof line.end_ms === "number") ? (line.end_ms / 1000)
			: (typeof nextLine?.start_ms === "number") ? (nextLine.start_ms / 1000)
			: Math.max(durationSeconds, startTime + 2)
		)
		lineVocals.push({
			Type: "Vocal",
			Text: text,
			StartTime: startTime,
			EndTime: Math.max(endTime, startTime + 0.05),
			OppositeAligned: false
		})
	}

	if (lineVocals.length === 0) {
		return undefined
	}

	return {
		Type: "Line",
		StartTime: lineVocals[0].StartTime,
		EndTime: lineVocals[lineVocals.length - 1].EndTime,
		Content: lineVocals
	}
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
		const lines = record.plainLyrics
			.split(/\r?\n/)
			.map(line => line.trim())
			.filter(line => line.length > 0)
			.map(text => ({ Text: text }))

		if (lines.length > 0) {
			return {
				Type: "Static",
				Lines: lines
			}
		}
	}

	return undefined
}

const PickBestLrcLibSearchMatch = (
	records: LrcLibRecord[],
	durationSeconds: number
): (LrcLibRecord | undefined) => {
	const withinTolerance = records.filter(
		record => (
			(record.instrumental !== true)
			&& (
				(typeof record.duration !== "number")
				|| (Math.abs(record.duration - durationSeconds) <= 6)
			)
			&& Boolean(record.lyricsfile || record.syncedLyrics || record.plainLyrics)
		)
	)
	if (withinTolerance.length === 0) {
		return undefined
	}

	const ScoreRecord = (record: LrcLibRecord): number => {
		const typeScore = (
			record.lyricsfile ? 300
			: record.syncedLyrics ? 200
			: 100
		)
		const durationPenalty = (
			(typeof record.duration === "number")
			? Math.abs(record.duration - durationSeconds)
			: 5
		)
		return (typeScore - durationPenalty)
	}

	return withinTolerance.sort((a, b) => ScoreRecord(b) - ScoreRecord(a))[0]
}

const FetchFromLrcLib = async (
	query: TrackQueryMetadata
): Promise<{ lyrics?: ProviderLyrics; instrumental?: boolean; networkError?: boolean }> => {
	const cleanTitle = CleanTrackTitle(query.title)
	const primaryArtist = (query.artists[0] ?? "").trim()
	if ((cleanTitle.length === 0) || (primaryArtist.length === 0)) {
		return {}
	}

	const getParams = new URLSearchParams({
		artist_name: primaryArtist,
		track_name: cleanTitle,
		duration: Math.round(query.durationSeconds).toString()
	})
	if ((query.album !== undefined) && (query.album.trim().length > 0)) {
		getParams.set("album_name", query.album.trim())
	}

	const exactResponse = await FetchJsonWithTimeout<LrcLibRecord>(
		`https://lrclib.net/api/get?${getParams.toString()}`
	)
	if (exactResponse.networkError) {
		return { networkError: true }
	}
	if (exactResponse.data !== undefined) {
		if (exactResponse.data.instrumental) {
			return { instrumental: true }
		}
		const parsed = ParseLrcLibRecord(exactResponse.data, query.durationSeconds)
		if (parsed !== undefined) {
			return { lyrics: parsed }
		}
	}

	// Fallback to LRCLIB search if exact match missed (e.g. album name mismatch)
	const searchParams = new URLSearchParams({
		track_name: cleanTitle,
		artist_name: primaryArtist
	})
	const searchResponse = await FetchJsonWithTimeout<LrcLibRecord[]>(
		`https://lrclib.net/api/search?${searchParams.toString()}`
	)
	if (searchResponse.networkError) {
		return { networkError: true }
	}
	if (Array.isArray(searchResponse.data)) {
		const best = PickBestLrcLibSearchMatch(searchResponse.data, query.durationSeconds)
		if (best !== undefined) {
			return { lyrics: ParseLrcLibRecord(best, query.durationSeconds) }
		}
	}

	return {}
}

// Provider 3: Spotify native color-lyrics fallback
const FetchFromSpotifyColorLyrics = async (
	query: TrackQueryMetadata
): Promise<{ lyrics?: ProviderLyrics; networkError?: boolean }> => {
	try {
		const path = (
			((query.coverArtUrl !== undefined) && (query.coverArtUrl.length > 0))
			? `/track/${encodeURIComponent(query.trackId)}/image/${encodeURIComponent(query.coverArtUrl)}`
			: `/track/${encodeURIComponent(query.trackId)}`
		)

		const response = await (
			SpotifyRequestBuilder.build()
			.withHost("https://spclient.wg.spotify.com/color-lyrics/v2")
			.withPath(path)
			.withQueryParameters({ format: "json", vocalRemoval: false })
			.withEndpointIdentifier("/track/{trackId}")
			.send() as Promise<{ ok: boolean; status: number; body?: SpotifyColorLyricsResponse }>
		)

		if (!response?.ok || !Array.isArray(response.body?.lyrics?.lines)) {
			return {}
		}

		const { syncType, lines } = response.body.lyrics
		if (lines.length === 0) {
			return {}
		}

		if (syncType === "LINE_SYNCED") {
			const content: LineVocal[] = []
			for (let index = 0; index < lines.length; index += 1) {
				const line = lines[index]
				const text = (line.words ?? "").trim()
				if (text.length === 0) {
					continue
				}

				const startTime = (Number(line.startTimeMs ?? 0) / 1000)
				const nextLine = lines[index + 1]
				const rawEndMs = Number(line.endTimeMs ?? 0)
				const endTime = (
					(rawEndMs > Number(line.startTimeMs ?? 0)) ? (rawEndMs / 1000)
					: (nextLine?.startTimeMs !== undefined) ? (Number(nextLine.startTimeMs) / 1000)
					: Math.max(query.durationSeconds, startTime + 2)
				)

				content.push({
					Type: "Vocal",
					Text: text,
					StartTime: startTime,
					EndTime: Math.max(endTime, startTime + 0.05),
					OppositeAligned: false
				})
			}

			if (content.length === 0) {
				return {}
			}

			return {
				lyrics: {
					Type: "Line",
					StartTime: content[0].StartTime,
					EndTime: content[content.length - 1].EndTime,
					Content: content
				}
			}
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
	} catch (_) {
		return { networkError: true }
	}
}

// Public Multi-Provider Fetcher
export const FetchLyricsForTrack = async (query: TrackQueryMetadata): Promise<LyricsFetchResult> => {
	let hadNetworkError = false

	// 1. LyricsPlus (Apple Music TTML syllable-level karaoke)
	const lyricsPlusResult = await FetchFromLyricsPlus(query)
	if (lyricsPlusResult.lyrics !== undefined) {
		return { lyrics: lyricsPlusResult.lyrics, cacheableMiss: false }
	}
	if (lyricsPlusResult.networkError) {
		hadNetworkError = true
	}

	// 2. LRCLIB (word-synced YAML -> LRC -> plain)
	const lrcLibResult = await FetchFromLrcLib(query)
	if (lrcLibResult.lyrics !== undefined) {
		return { lyrics: lrcLibResult.lyrics, cacheableMiss: false }
	}
	if (lrcLibResult.instrumental) {
		return { lyrics: undefined, cacheableMiss: true }
	}
	if (lrcLibResult.networkError) {
		hadNetworkError = true
	}

	// 3. Spotify color-lyrics fallback
	const spotifyResult = await FetchFromSpotifyColorLyrics(query)
	if (spotifyResult.lyrics !== undefined) {
		return { lyrics: spotifyResult.lyrics, cacheableMiss: false }
	}
	if (spotifyResult.networkError) {
		hadNetworkError = true
	}

	return {
		lyrics: undefined,
		cacheableMiss: !hadNetworkError
	}
}
