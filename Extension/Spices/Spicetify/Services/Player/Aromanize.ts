// NPM
import { romanize as koromanRomanize } from "npm:koroman@1.0.16"

// Shared Types
import type { SyllableMetadata } from "@Universal/Types/Lyrics.ts"

// Exported Ruleset Type (preserved for backwards compatibility with existing callers)
export type AromanizeRuleset = (
	| "RevisedRomanizationTranscription"
	| "RevisedRomanizationTransliteration"
	| "Skats"
	| "IndonesionTranscription"
)

// Constants
const ZeroWidthRegex = /[\u200B-\u200D\uFEFF\u2060]/g
const ContiguousHangulRegex = /[\uAC00-\uD7A3]+/g
const AnyHangulRegex = /[\uAC00-\uD7A3]/

// Extensible custom dictionary for Korean lyric edge cases (e.g. compound ㄴ-insertion / sait-siot / songwriter quirks)
let KoreanCustomDictionary: Record<string, string> = {}

export const GetKoreanCustomDictionary = (): Record<string, string> => ({ ...KoreanCustomDictionary })

export const SetKoreanCustomDictionary = (dict?: Record<string, string> | null): void => {
	KoreanCustomDictionary = (dict ? { ...dict } : {})
}

export const AddKoreanCustomDictionary = (entries: Record<string, string>): void => {
	KoreanCustomDictionary = { ...KoreanCustomDictionary, ...entries }
}

export const ClearKoreanCustomDictionary = (): void => {
	KoreanCustomDictionary = {}
}

// Helper: Romanize a single contiguous Hangul run using koroman (standard Revised Romanization + pronunciation rules)
const RomanizeHangulRun = (
	hangulRun: string,
	useHyphen: boolean = false,
	usePronunciationRules: boolean = true
): string => {
	const hasCustomDict = (Object.keys(KoreanCustomDictionary).length > 0)
	return koromanRomanize(hangulRun, {
		useHyphen,
		usePronunciationRules,
		useCustomDictionary: false,
		...(hasCustomDict ? { customDictionary: KoreanCustomDictionary } : {})
	})
}

// Strip zero-width/invisible characters that can split Hangul syllables (e.g. "놓\u200B고" -> "놓고")
const StripZeroWidthBetweenHangul = (text: string): string => {
	return text.replace(ZeroWidthRegex, "")
}

/**
 * Romanize Korean Hangul text using koroman (standard Revised Romanization with pronunciation rules).
 * Only contiguous Hangul runs (/[\uAC00-\uD7A3]+/g) are converted; English words, casing, numbers,
 * and punctuation remain completely untouched.
 *
 * Public default export signature preserved for backwards compatibility.
 */
const Aromanize = (
	text: string,
	ruleset: AromanizeRuleset = "RevisedRomanizationTranscription",
	syllableHyphenation: string = ""
): string => {
	if (!text || !AnyHangulRegex.test(text)) {
		return text
	}

	const cleaned = StripZeroWidthBetweenHangul(text)
	// Preserve optional hyphenation if a caller explicitly passes one; default is false (no hyphens)
	const useHyphen = (syllableHyphenation.length > 0)
	const usePronunciationRules = (ruleset !== "RevisedRomanizationTransliteration")

	return cleaned.replace(ContiguousHangulRegex, (run) => {
		const romanized = RomanizeHangulRun(run, useHyphen, usePronunciationRules)
		if (useHyphen && (syllableHyphenation !== "-")) {
			return romanized.replaceAll("-", syllableHyphenation)
		}
		return romanized
	})
}

export default Aromanize

// Helper: Distribute a romanized Hangul word back across overlapping syllable spans proportionally
// by each span's isolated romanized length, preserving exact total characters (slices.join("") === fullRomaji)
const DistributeKoreanRomajiAcrossSpans = (
	hangulChunks: string[],
	fullRomaji: string
): string[] => {
	const count = hangulChunks.length
	if (count === 0) return []
	if (count === 1) return [fullRomaji]
	if (fullRomaji.length === 0) return Array.from({ length: count }, () => "")

	const weights = hangulChunks.map((chunk) => {
		const isolated = koromanRomanize(chunk, {
			useHyphen: false,
			usePronunciationRules: false,
			useCustomDictionary: false
		})
		return Math.max(1, isolated.length)
	})
	const totalWeight = weights.reduce((sum, w) => sum + w, 0)

	const slices: string[] = []
	let cursor = 0
	let cumulativeWeight = 0
	for (let i = 0; i < count; i += 1) {
		cumulativeWeight += weights[i]
		const targetEnd = (
			(i === (count - 1))
			? fullRomaji.length
			: Math.min(fullRomaji.length, Math.max(cursor, Math.round((cumulativeWeight / totalWeight) * fullRomaji.length)))
		)
		slices.push(fullRomaji.slice(cursor, targetEnd))
		cursor = targetEnd
	}
	return slices
}

/**
 * Full-line/full-word Korean syllable romanizer for karaoke timing arrays.
 * Joins intra-word Hangul syllables across timing boundaries (preserving real word spaces and
 * non-Hangul English/Japanese/punctuation tokens), runs koroman once per contiguous Hangul word,
 * and maps the romanized text back onto the original timing spans with clean IsPartOfWord flags.
 */
export const RomanizeKoreanSyllables = (syllables: SyllableMetadata[]): boolean => {
	if (syllables.length === 0) {
		return false
	}

	// Read each syllable's effective text (preserving any prior Japanese RomanizedText on mixed lines)
	const cleanedTexts = syllables.map((s) => StripZeroWidthBetweenHangul(s.RomanizedText ?? s.Text))
	if (!cleanedTexts.some((t) => AnyHangulRegex.test(t))) {
		return false
	}

	// Detect whether explicit whitespace-only tokens exist (e.g. ["정","신","을"," ","놓","고"," ","널"])
	const hasExplicitSpaceTokens = cleanedTexts.some((t, idx) => (t.length > 0) && /^\s+$/.test(t) && (syllables[idx].Text.length > 0))

	// Build a joined line string across all syllables while tracking each syllable's [start, end) span
	// and real word boundaries.
	type SpanInfo = {
		index: number;
		start: number;
		end: number;
		cleaned: string;
		isZeroWidthOnly: boolean;
		isWhitespaceOnly: boolean;
		hadGapBefore: boolean;
	}
	const spans: SpanInfo[] = []
	let fullLine = ""
	let pendingSpaceGap = false

	for (let i = 0; i < syllables.length; i += 1) {
		const raw = cleanedTexts[i]
		const isZeroWidthOnly = (raw.length === 0)
		const isWhitespaceOnly = (!isZeroWidthOnly && /^\s+$/.test(raw))

		if (isZeroWidthOnly) {
			spans.push({
				index: i,
				start: fullLine.length,
				end: fullLine.length,
				cleaned: "",
				isZeroWidthOnly: true,
				isWhitespaceOnly: false,
				hadGapBefore: false
			})
			continue
		}

		if (isWhitespaceOnly) {
			pendingSpaceGap = true
			spans.push({
				index: i,
				start: fullLine.length,
				end: fullLine.length,
				cleaned: "",
				isZeroWidthOnly: false,
				isWhitespaceOnly: true,
				hadGapBefore: false
			})
			continue
		}

		// Determine if there is a real word boundary before this token
		let hadGapBefore = false
		if (spans.some((sp) => !sp.isZeroWidthOnly && !sp.isWhitespaceOnly)) {
			const prevNonEmpty = [...spans].reverse().find((sp) => !sp.isZeroWidthOnly && !sp.isWhitespaceOnly)
			const prevSyllable = (prevNonEmpty !== undefined) ? syllables[prevNonEmpty.index] : undefined
			const prevHadTrailingSpace = (prevNonEmpty !== undefined) && /\s$/.test(cleanedTexts[prevNonEmpty.index])
			const currHasLeadingSpace = /^\s/.test(raw)

			const boundaryFromFlag = (
				!hasExplicitSpaceTokens
				&& (prevSyllable !== undefined)
				&& (prevSyllable.IsPartOfWord === false)
			)

			if (pendingSpaceGap || prevHadTrailingSpace || currHasLeadingSpace || boundaryFromFlag) {
				fullLine += " "
				hadGapBefore = true
			}
		}
		pendingSpaceGap = false

		const trimmed = raw.trim()
		const start = fullLine.length
		fullLine += trimmed
		const end = fullLine.length
		spans.push({
			index: i,
			start,
			end,
			cleaned: trimmed,
			isZeroWidthOnly: false,
			isWhitespaceOnly: false,
			hadGapBefore
		})
	}

	// Prepare mutable output segments initialized from each span's cleaned text
	// (each character position inside a span can be replaced when part of a Hangul run)
	const outputChunks: string[] = spans.map((sp) => sp.cleaned)
	const spanReplacements = new Map<number, Array<{ start: number; end: number; text: string }>>()
	const touchedByKorean = new Set<number>()
	const joinedIntoWordNext = new Set<number>()

	// Find every contiguous Hangul run in fullLine and romanize it ONCE with full word context
	ContiguousHangulRegex.lastIndex = 0
	let match: (RegExpExecArray | null)
	while ((match = ContiguousHangulRegex.exec(fullLine)) !== null) {
		const runStart = match.index
		const runEnd = (runStart + match[0].length)
		const fullRomaji = RomanizeHangulRun(match[0], false, true)

		// Collect all spans overlapping [runStart, runEnd)
		const overlapping: Array<{
			spanIdx: number;
			localStart: number;
			localEnd: number;
			hangulSlice: string;
		}> = []
		for (let s = 0; s < spans.length; s += 1) {
			const sp = spans[s]
			if (sp.isZeroWidthOnly || sp.isWhitespaceOnly) continue
			if ((sp.end > runStart) && (sp.start < runEnd)) {
				const ovStart = Math.max(sp.start, runStart)
				const ovEnd = Math.min(sp.end, runEnd)
				overlapping.push({
					spanIdx: s,
					localStart: (ovStart - sp.start),
					localEnd: (ovEnd - sp.start),
					hangulSlice: sp.cleaned.slice(ovStart - sp.start, ovEnd - sp.start)
				})
			}
		}

		if (overlapping.length === 0) continue

		const distributed = DistributeKoreanRomajiAcrossSpans(
			overlapping.map((o) => o.hangulSlice),
			fullRomaji
		)

		// Apply replacements (note: a single span could theoretically contain multiple Hangul runs,
		// so we track per-span replacements in a list and rebuild after the loop)
		for (let k = 0; k < overlapping.length; k += 1) {
			const ov = overlapping[k]
			touchedByKorean.add(ov.spanIdx)
			if (k < (overlapping.length - 1)) {
				joinedIntoWordNext.add(ov.spanIdx)
			}
		}

		// Record replacements keyed by spanIdx
		for (let k = 0; k < overlapping.length; k += 1) {
			const ov = overlapping[k]
			const list = spanReplacements.get(ov.spanIdx) ?? []
			list.push({ start: ov.localStart, end: ov.localEnd, text: distributed[k] })
			spanReplacements.set(ov.spanIdx, list)
		}
	}

	return ApplyKoreanSpanOutputs(syllables, spans, outputChunks, spanReplacements, touchedByKorean, joinedIntoWordNext, hasExplicitSpaceTokens)
}

const ApplyKoreanSpanOutputs = (
	syllables: SyllableMetadata[],
	spans: Array<{ index: number; cleaned: string; isZeroWidthOnly: boolean; isWhitespaceOnly: boolean; hadGapBefore: boolean }>,
	outputChunks: string[],
	replacements: Map<number, Array<{ start: number; end: number; text: string }>>,
	touchedByKorean: Set<number>,
	joinedIntoWordNext: Set<number>,
	hasExplicitSpaceTokens: boolean
): boolean => {
	if (touchedByKorean.size === 0) {
		return false
	}

	for (let i = 0; i < spans.length; i += 1) {
		const sp = spans[i]
		const syllable = syllables[sp.index]

		if (sp.isZeroWidthOnly || sp.isWhitespaceOnly) {
			syllable.RomanizedText = ""
			syllable.IsPartOfWord = true
			continue
		}

		const reps = replacements.get(i)
		if (reps !== undefined && reps.length > 0) {
			// Apply replacements from left to right on sp.cleaned
			reps.sort((a, b) => a.start - b.start)
			let built = ""
			let pos = 0
			for (const rep of reps) {
				if (rep.start > pos) {
					built += sp.cleaned.slice(pos, rep.start)
				}
				built += rep.text
				pos = rep.end
			}
			if (pos < sp.cleaned.length) {
				built += sp.cleaned.slice(pos)
			}
			syllable.RomanizedText = built
		} else if (syllable.RomanizedText === undefined) {
			// Non-Hangul token on a Korean syllable line (e.g. English word) stays untouched
			syllable.RomanizedText = outputChunks[i]
		}

		// Update IsPartOfWord cleanly so joined Hangul words have no intra-word spaces
		// and word boundaries before spaces or next words get IsPartOfWord = false
		if (joinedIntoWordNext.has(i)) {
			syllable.IsPartOfWord = true
		} else if (touchedByKorean.has(i)) {
			// End of a Hangul word run: find next non-empty span
			let nextNonEmptyIdx = -1
			for (let j = i + 1; j < spans.length; j += 1) {
				if (!spans[j].isZeroWidthOnly && !spans[j].isWhitespaceOnly) {
					nextNonEmptyIdx = j
					break
				}
			}
			if (nextNonEmptyIdx === -1) {
				syllable.IsPartOfWord = false
			} else if (spans[nextNonEmptyIdx].hadGapBefore || hasExplicitSpaceTokens) {
				syllable.IsPartOfWord = false
			}
		} else if (hasExplicitSpaceTokens) {
			// For non-Hangul tokens when explicit whitespace tokens were provided, mark word boundary before whitespace
			const nextSpan = spans[i + 1]
			if (nextSpan !== undefined && nextSpan.isWhitespaceOnly) {
				syllable.IsPartOfWord = false
			}
		}
	}

	return true
}
