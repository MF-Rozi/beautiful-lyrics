// Shared Boundary Modules
import type {
	Lyrics as ProviderLyrics,
	TextMetadata
} from "@Universal/Types/Lyrics.ts"
export type { ProviderLyrics }

// Language Modules
import { franc } from "npm:franc@^6.2.0"
import pinyin from "@Pinyin/Source/main.ts"
import Aromanize, { RomanizeKoreanSyllables } from "./Aromanize.ts"
import { RomanizeJapaneseLineText, RomanizeJapaneseSyllables } from "./JapaneseRomanizer.ts"

// Cache Version (bump whenever romanization logic or dictionary overrides change)
export const ROMANIZER_VERSION = 7

// Lyrics Types
type NaturalAlignment = ("Right" | "Left")
export type RomanizedLanguage = ("Chinese" | "Japanese" | "Korean")
type BaseInformation = {
	NaturalAlignment: NaturalAlignment;
	Language: string;
	RomanizedLanguage?: RomanizedLanguage;
	RomanizationFailed?: boolean;
}
export type TransformedLyrics = (
	BaseInformation
	& ProviderLyrics
)

// Behavior Constants
const MinimumInterludeDuration = 2
const EndInterludeEarlyBy = 0.25 // Seconds before our analytical end. This is used as a prep for the next vocal

// Language Recognition Constants
const RightToLeftLanguages = [
	// Persian
	'pes', 'urd',
	
	// Arabic Languages
	'arb', 'uig', // Do not include "zlm" (Malay), it is in Arabic script but it's not written right-to-left

	// Hebrew Languages
	'heb', 'ydd',

	// Mende Languages
	'men'
]

const ZeroWidthRegex = /[\u200B-\u200D\uFEFF\u2060]/g
const KoreanTextTest = /[\uac00-\ud7af]|[\u1100-\u11ff]|[\u3130-\u318f]|[\ua960-\ua97f]|[\ud7b0-\ud7ff]/
const ChineseTextText = /([\u4E00-\u9FFF])/
const StartsWithHanziRegex = /^[\u4E00-\u9FFF]/
const EndsWithHanziRegex = /[\u4E00-\u9FFF]$/
const CjkPunctuationRegex = /^[\u3001\u3002\uff0c\uff0e\uff01\uff1f\uff1a\uff1b\u300c-\u3015\uff08\uff09\u2026\u30fb]+$/
const JapaneseTextText = /([ぁ-んァ-ン])/
// Strictly Simplified-Chinese-only characters (absent from standard Japanese Joyo/Shinjitai kanji)
const StrictChineseOnlyRegex = /[你您们这吗呢吧咱啥么个为从给让说对错还觉听读实经总应欢过时发样爱现]/

const RomanizedLanguagePriority: RomanizedLanguage[] = ["Japanese", "Korean", "Chinese"]

// Helper Methods
const GetNaturalAlignment = (language: string): NaturalAlignment => {
	return (RightToLeftLanguages.includes(language) ? "Right" : "Left")
}

// Format Chinese text by running Pinyin ONLY on contiguous Hanzi runs so '-' appears
// strictly between adjacent romanized Hanzi syllables (never next to spaces, punctuation, or English).
const FormatChinesePinyinText = async (text: string): Promise<string> => {
	const cleaned = text.replace(ZeroWidthRegex, "")
	if (!ChineseTextText.test(cleaned)) {
		return cleaned
	}

	const parts: string[] = []
	let lastIndex = 0
	for (const match of cleaned.matchAll(/[\u4E00-\u9FFF]+/g)) {
		const matchIndex = match.index ?? 0
		if (matchIndex > lastIndex) {
			parts.push(cleaned.slice(lastIndex, matchIndex))
		}
		const hanziRun = match[0]
		const syllables = await pinyin(hanziRun, { segment: false, group: true })
		parts.push(syllables.map(entry => String(entry)).filter(s => s.length > 0).join("-"))
		lastIndex = (matchIndex + hanziRun.length)
	}
	if (lastIndex < cleaned.length) {
		parts.push(cleaned.slice(lastIndex))
	}

	return parts.join("")
}

const GenerateChineseRomanization = <L extends TextMetadata>(
	lyricMetadata: L,
	primaryLanguage: string
): Promise<RomanizedLanguage | void> => {
	if ((primaryLanguage === "cmn") || ChineseTextText.test(lyricMetadata.Text)) {
		return (
			FormatChinesePinyinText(lyricMetadata.Text)
			.then(formatted => {
				lyricMetadata.RomanizedText = formatted
				return "Chinese" as const
			})
			.catch((error) => {
				console.warn("[BeautifulLyrics] Chinese romanization failed:", error)
			})
		)
	} else {
		return Promise.resolve()
	}
}

const RomanizeChineseSyllables = async (
	syllables: Array<TextMetadata & { IsPartOfWord: boolean }>
): Promise<boolean> => {
	if (syllables.length === 0) {
		return false
	}

	const cleanedTexts = syllables.map(s => s.Text.replace(ZeroWidthRegex, ""))
	if (!cleanedTexts.some(t => ChineseTextText.test(t))) {
		return false
	}

	const hasExplicitSpaceTokens = cleanedTexts.some(t => (t.length > 0) && /^\s+$/.test(t))
	const originalPartOfWord = syllables.map(s => s.IsPartOfWord)

	let anyRomanized = false
	for (let i = 0; i < syllables.length; i += 1) {
		const raw = cleanedTexts[i]
		const syllable = syllables[i]

		if ((raw.length === 0) || /^\s+$/.test(raw)) {
			syllable.RomanizedText = ""
			syllable.IsPartOfWord = true
			continue
		}

		// Locate the next non-empty syllable and detect whether a real word break separates them
		let nextIdx = -1
		let sawSpaceBetween = /\s$/.test(raw)
		for (let j = i + 1; j < syllables.length; j += 1) {
			const nextRaw = cleanedTexts[j]
			if (nextRaw.length === 0) {
				continue
			}
			if (/^\s+$/.test(nextRaw)) {
				sawSpaceBetween = true
				continue
			}
			if (/^\s/.test(nextRaw)) {
				sawSpaceBetween = true
			}
			nextIdx = j
			break
		}

		const trimmed = raw.trim()
		const nextTrimmed = (nextIdx >= 0) ? cleanedTexts[nextIdx].trim() : ""
		const hasWordBreakAfter = (
			(nextIdx === -1)
			|| sawSpaceBetween
			|| (!hasExplicitSpaceTokens && (originalPartOfWord[i] === false))
		)

		if (ChineseTextText.test(trimmed)) {
			try {
				let formatted = await FormatChinesePinyinText(trimmed)
				const nextStartsWithHanzi = ((nextIdx >= 0) && StartsWithHanziRegex.test(nextTrimmed))
				const endsWithHanzi = EndsWithHanziRegex.test(trimmed)

				if (!hasWordBreakAfter && endsWithHanzi && nextStartsWithHanzi) {
					formatted += "-"
					syllable.IsPartOfWord = true
				} else if (hasWordBreakAfter) {
					syllable.IsPartOfWord = false
				} else if (CjkPunctuationRegex.test(nextTrimmed)) {
					syllable.IsPartOfWord = true
				} else {
					syllable.IsPartOfWord = originalPartOfWord[i]
				}

				syllable.RomanizedText = formatted
				anyRomanized = true
			} catch (error) {
				console.warn("[BeautifulLyrics] Chinese syllable romanization failed:", error)
			}
		} else {
			syllable.RomanizedText = trimmed
			if (hasWordBreakAfter) {
				syllable.IsPartOfWord = false
			} else if (CjkPunctuationRegex.test(trimmed)) {
				syllable.IsPartOfWord = true
			}
		}
	}

	return anyRomanized
}

const GenerateJapaneseRomanization = <L extends TextMetadata>(
	lyricMetadata: L,
	onTransientFailure?: () => void
): Promise<RomanizedLanguage | void> => {
	return (
		RomanizeJapaneseLineText(lyricMetadata.Text, onTransientFailure)
		.then(
			result => {
				if (result !== undefined) {
					lyricMetadata.RomanizedText = (
						KoreanTextTest.test(result)
						? Aromanize(result, "RevisedRomanizationTranscription")
						: result
					)
					return "Japanese" as const
				}
				return undefined
			}
		)
	)
}

const GenerateKoreanRomanization = <L extends TextMetadata>(
	lyricMetadata: L
): Promise<RomanizedLanguage | void> => {
	lyricMetadata.RomanizedText = Aromanize(lyricMetadata.Text, "RevisedRomanizationTranscription")
	return Promise.resolve("Korean")
}

const GenerateRomanization = <L extends TextMetadata, I extends BaseInformation>(
	lyricMetadata: L,
	rootInformation: I,
	isJapaneseTrack: boolean,
	usedLanguages: Set<RomanizedLanguage>,
	onTransientFailure: () => void
): Promise<void> => {
	const text = lyricMetadata.Text
	const hasKana = JapaneseTextText.test(text)
	const hasHangul = KoreanTextTest.test(text)
	const hasHanzi = ChineseTextText.test(text)

	// Pure Hangul (no kana): route directly to Korean even on a Japanese track
	if (hasHangul && !hasKana) {
		return GenerateKoreanRomanization(lyricMetadata).then(lang => {
			if (lang !== undefined) usedLanguages.add(lang)
		})
	}

	// Any line with kana: route to Japanese only; never fall through to Chinese Pinyin on failure
	if (hasKana) {
		return GenerateJapaneseRomanization(lyricMetadata, onTransientFailure).then(lang => {
			if (lang !== undefined) usedLanguages.add(lang)
		})
	}

	// Hanzi-only (no kana, no Hangul)
	if (hasHanzi) {
		const isChineseLine = (
			(rootInformation.Language === "cmn")
			|| (isJapaneseTrack && StrictChineseOnlyRegex.test(text))
		)
		if (isChineseLine || ((rootInformation.Language !== "jpn") && !isJapaneseTrack)) {
			return GenerateChineseRomanization(lyricMetadata, rootInformation.Language).then(lang => {
				if (lang !== undefined) usedLanguages.add(lang)
			})
		}

		// Pure-kanji line on a Japanese track: route to Japanese only; do not fall back to Chinese Pinyin
		return GenerateJapaneseRomanization(lyricMetadata, onTransientFailure).then(lang => {
			if (lang !== undefined) usedLanguages.add(lang)
		})
	}

	return Promise.resolve()
}

// Transformation Methods
export const TransformProviderLyrics = (providerLyrics: ProviderLyrics): Promise<TransformedLyrics> => {
	// Type-case for the future
	const lyrics = (providerLyrics as TransformedLyrics)
	const usedLanguages = new Set<RomanizedLanguage>()
	let romanizationFailed = false
	let isJapaneseTrack = false
	const onTransientFailure = () => {
		romanizationFailed = true
	}

	// First, determine our language/natural-alignment and then romanize
	const romanizationPromises: Promise<void>[] = []
	if (lyrics.Type === "Static") {
		// Determine our language AND natural-alignment
		{
			const textToProcess = lyrics.Lines.map(line => line.Text).join("\n")

			// Determine our language
			const language = franc(textToProcess)

			// Now update our natural alignment and language
			lyrics.Language = language
			lyrics.NaturalAlignment = GetNaturalAlignment(language)
			isJapaneseTrack = ((language === "jpn") || JapaneseTextText.test(textToProcess))
		}

		// Go through and romanize everything
		for(const lyricMetadata of lyrics.Lines) {
			romanizationPromises.push(
				GenerateRomanization(lyricMetadata, lyrics, isJapaneseTrack, usedLanguages, onTransientFailure)
			)
		}
	} else if (lyrics.Type === "Line") {
		// Determine our language AND natural-alignment
		{
			// Put all our text together for processing
			const lines = []
			for (const vocalGroup of lyrics.Content) {
				if (vocalGroup.Type === "Vocal") {
					lines.push(vocalGroup.Text)
				}
			}
			const textToProcess = lines.join("\n") 

			// Determine our language
			const language = franc(textToProcess)

			// Now update our natural alignment and language
			lyrics.Language = language
			lyrics.NaturalAlignment = GetNaturalAlignment(language)
			isJapaneseTrack = ((language === "jpn") || JapaneseTextText.test(textToProcess))
		}

		// Go through and romanize everything
		for(const vocalGroup of lyrics.Content) {
			if (vocalGroup.Type == "Vocal") {
				romanizationPromises.push(
					GenerateRomanization(vocalGroup, lyrics, isJapaneseTrack, usedLanguages, onTransientFailure)
				)
			}
		}
	} else if (lyrics.Type === "Syllable") {
		// Determine our language AND natural-alignment
		{
			// Put all our text together for processing
			const lines = []
			for (const vocalGroup of lyrics.Content) {
				if ((vocalGroup.Type === "Vocal") && (vocalGroup.Lead.Syllables.length > 0)) {
					let text = vocalGroup.Lead.Syllables[0].Text
					for (let index = 1; index < vocalGroup.Lead.Syllables.length; index += 1) {
						const syllable = vocalGroup.Lead.Syllables[index]
						text += `${syllable.IsPartOfWord ? "" : " "}${syllable.Text}`
					}

					lines.push(text)
				}
			}
			const textToProcess = lines.join("\n") 

			// Determine our language
			const language = franc(textToProcess)

			// Now update our natural alignment and language
			lyrics.Language = language
			lyrics.NaturalAlignment = GetNaturalAlignment(language)
		}

		// Go through and romanize everything (check both lead & background vocals for kana)
		const allSyllableText = lyrics.Content.map(v => {
			if (v.Type !== "Vocal") return ""
			const leadText = v.Lead.Syllables.map(s => s.Text).join("")
			const bgText = (v.Background ?? []).map(bg => bg.Syllables.map(s => s.Text).join("")).join("")
			return `${leadText}${bgText}`
		}).join("\n")
		isJapaneseTrack = ((lyrics.Language === "jpn") || JapaneseTextText.test(allSyllableText))

		const processSyllables = (syllables: typeof lyrics.Content extends Array<infer Item> ? (Item extends { Type: "Vocal"; Lead: { Syllables: infer S } } ? S : never) : never) => {
			const lineText = syllables.map(s => s.Text).join("")
			const hasKana = JapaneseTextText.test(lineText)
			const hasHangul = KoreanTextTest.test(lineText)
			const hasHanzi = ChineseTextText.test(lineText)

			// Pure Korean line (no kana): romanize full joined Hangul words once, then re-align to timing spans
			if (hasHangul && !hasKana) {
				if (RomanizeKoreanSyllables(syllables)) {
					usedLanguages.add("Korean")
				}
				return
			}

			// Clearly Chinese line (no kana; either non-Japanese track with Hanzi, primary language cmn, or simplified-only Hanzi)
			if (!hasKana && hasHanzi && (!isJapaneseTrack || (lyrics.Language === "cmn") || StrictChineseOnlyRegex.test(lineText))) {
				romanizationPromises.push(
					RomanizeChineseSyllables(syllables).then(romanized => {
						if (romanized) usedLanguages.add("Chinese")
					})
				)
				return
			}

			if (isJapaneseTrack && (hasKana || hasHanzi)) {
				romanizationPromises.push(
					RomanizeJapaneseSyllables(syllables, onTransientFailure).then(romanized => {
						if (romanized) {
							usedLanguages.add("Japanese")
							if (hasHangul) {
								RomanizeKoreanSyllables(syllables)
							}
						}
					})
				)
				return
			}

			if (!isJapaneseTrack) {
				for (const syllable of syllables) {
					romanizationPromises.push(
						GenerateRomanization(syllable, lyrics, false, usedLanguages, onTransientFailure)
					)
				}
			}
		}

		for (const vocalGroup of lyrics.Content) {
			if (vocalGroup.Type == "Vocal") {
				processSyllables(vocalGroup.Lead.Syllables)
				if (vocalGroup.Background !== undefined) {
					for (const backgroundVocal of vocalGroup.Background) {
						processSyllables(backgroundVocal.Syllables)
					}
				}
			}
		}
	}

	return (
		// Wait for our romaniazation process to finish
		Promise.all(romanizationPromises)

		// Then add in interludes according to our preferences
		.then(
			() => {
				if (usedLanguages.size > 0) {
					if (lyrics.Language === "jpn" && usedLanguages.has("Japanese")) {
						lyrics.RomanizedLanguage = "Japanese"
					} else if (lyrics.Language === "kor" && usedLanguages.has("Korean")) {
						lyrics.RomanizedLanguage = "Korean"
					} else if (lyrics.Language === "cmn" && usedLanguages.has("Chinese")) {
						lyrics.RomanizedLanguage = "Chinese"
					} else if (isJapaneseTrack && usedLanguages.has("Japanese")) {
						lyrics.RomanizedLanguage = "Japanese"
					} else {
						lyrics.RomanizedLanguage = RomanizedLanguagePriority.find(lang => usedLanguages.has(lang))
					}
				}
				if (romanizationFailed) {
					lyrics.RomanizationFailed = true
				}

				if (lyrics.Type === "Static") {
					return
				}

				// Go through and grab our start/end times
				const vocalTimes: {
					StartTime: number;
					EndTime: number;
				}[] = []
				if (lyrics.Type === "Line") {
					for(const vocal of lyrics.Content) {
						if (vocal.Type === "Vocal") {
							vocalTimes.push(
								{
									StartTime: vocal.StartTime,
									EndTime: vocal.EndTime
								}
							)
						}
					}
				} else if (lyrics.Type === "Syllable") {
					for(const vocal of lyrics.Content) {
						if (vocal.Type === "Vocal") {
							let startTime = vocal.Lead.StartTime, endTime = vocal.Lead.EndTime
							if (vocal.Background !== undefined) {
								for(const backgroundVocal of vocal.Background) {
									startTime = Math.min(startTime, backgroundVocal.StartTime)
									endTime = Math.max(endTime, backgroundVocal.EndTime)
								}
							}
							vocalTimes.push(
								{
									StartTime: startTime,
									EndTime: endTime
								}
							)
						}
					}
				}

				if (vocalTimes.length === 0) {
					return
				}

				// First check if our first vocal-group needs an interlude before it
				let addedStartInterlude = false
				{
					const firstVocalGroup = vocalTimes[0]

					if (firstVocalGroup.StartTime >= MinimumInterludeDuration) {
						vocalTimes.unshift({StartTime: -1, EndTime: -1})
						lyrics.Content.unshift(
							{
								Type: "Interlude",

								StartTime: 0,
								EndTime: (firstVocalGroup.StartTime - EndInterludeEarlyBy)
							}
						)

						addedStartInterlude = true
					}
				}

				// Now go through our vocals and determine if we need to add an interlude anywhere
				for (
					let index = (vocalTimes.length - 1);
					index > (addedStartInterlude ? 1 : 0);
					index -= 1
				) {
					const endingVocalGroup = vocalTimes[index]
					const startingVocalGroup = vocalTimes[index - 1]

					if ((endingVocalGroup.StartTime - startingVocalGroup.EndTime) >= MinimumInterludeDuration) {
						vocalTimes.splice(index, 0, {StartTime: -1, EndTime: -1})
						lyrics.Content.splice(
							index,
							0,
							{
								Type: "Interlude",

								StartTime: startingVocalGroup.EndTime,
								EndTime: (endingVocalGroup.StartTime - EndInterludeEarlyBy)
							}
						)
					}
				}
			}
		)

		// Finally, return our lyrics
		.then(() => lyrics)
	)
}