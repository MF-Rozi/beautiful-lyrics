// Shared Boundary Modules
import type {
	Lyrics as ProviderLyrics,
	TextMetadata
} from "@Universal/Types/Lyrics.ts"
export type { ProviderLyrics }

// Language Modules
import { franc } from "npm:franc@^6.2.0"
import pinyin from "@Pinyin/Source/main.ts"
import Aromanize from "./Aromanize.ts"
import { RomanizeJapaneseLineText, RomanizeJapaneseSyllables } from "./JapaneseRomanizer.ts"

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

const KoreanTextTest = /[\uac00-\ud7af]|[\u1100-\u11ff]|[\u3130-\u318f]|[\ua960-\ua97f]|[\ud7b0-\ud7ff]/
const ChineseTextText = /([\u4E00-\u9FFF])/
const JapaneseTextText = /([ぁ-んァ-ン])/
// Strictly Simplified-Chinese-only characters (absent from standard Japanese Joyo/Shinjitai kanji)
const StrictChineseOnlyRegex = /[你您们这吗呢吧咱啥么个为从给让说对错还觉听读实经总应欢过时发样爱现]/

const RomanizedLanguagePriority: RomanizedLanguage[] = ["Japanese", "Korean", "Chinese"]

// Helper Methods
const GetNaturalAlignment = (language: string): NaturalAlignment => {
	return (RightToLeftLanguages.includes(language) ? "Right" : "Left")
}

const GenerateChineseRomanization = <L extends TextMetadata>(
	lyricMetadata: L,
	primaryLanguage: string
): Promise<RomanizedLanguage | void> => {
	if ((primaryLanguage === "cmn") || ChineseTextText.test(lyricMetadata.Text)) {
		return (
			pinyin(
				lyricMetadata.Text,
				{
					segment: false,
					group: true
				}
			)
			.then(result => {
				lyricMetadata.RomanizedText = result.join("-")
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
						? Aromanize(result, "RevisedRomanizationTransliteration")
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
	lyricMetadata.RomanizedText = Aromanize(lyricMetadata.Text, "RevisedRomanizationTransliteration")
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

			// Pure Korean line (no kana): never pass Hangul through Kuromoji
			if (hasHangul && !hasKana) {
				for (const syllable of syllables) {
					if (KoreanTextTest.test(syllable.Text)) {
						romanizationPromises.push(
							GenerateKoreanRomanization(syllable).then(lang => {
								if (lang !== undefined) usedLanguages.add(lang)
							})
						)
					}
				}
				return
			}

			// Clearly Chinese line (no kana, has simplified-only Hanzi or primary language is Chinese)
			if (!hasKana && hasHanzi && ((lyrics.Language === "cmn") || (isJapaneseTrack && StrictChineseOnlyRegex.test(lineText)))) {
				for (const syllable of syllables) {
					if (ChineseTextText.test(syllable.Text)) {
						romanizationPromises.push(
							GenerateChineseRomanization(syllable, lyrics.Language).then(lang => {
								if (lang !== undefined) usedLanguages.add(lang)
							})
						)
					}
				}
				return
			}

			if (isJapaneseTrack && (hasKana || hasHanzi)) {
				romanizationPromises.push(
					RomanizeJapaneseSyllables(syllables, onTransientFailure).then(romanized => {
						if (romanized) {
							usedLanguages.add("Japanese")
							if (hasHangul) {
								for (const syllable of syllables) {
									const target = (syllable.RomanizedText ?? syllable.Text)
									if (KoreanTextTest.test(target)) {
										syllable.RomanizedText = Aromanize(target, "RevisedRomanizationTransliteration")
									}
								}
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