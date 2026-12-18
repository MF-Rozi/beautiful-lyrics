// Shared Types
import type { SyllableMetadata } from "@Universal/Types/Lyrics.ts"
import type { IpadicFeatures } from "npm:@types/kuromoji@^0.1.3"

// Language Analyzer
import * as KuromojiAnalyzer from "./KuromojiAnalyzer.ts"

// Constants
const JapaneseCharRegex = /[\u3040-\u30ff\u3400-\u9fff\uf900-\ufaff]/
const PureKanaRegex = /^[\u3040-\u309f\u30a0-\u30ffー]+$/
const SmallKanaRegex = /^[ャュョァィゥェォゃゅょぁぃぅぇぉ]$/

const KatakanaToRomajiMap: Record<string, string> = {
	// Basic vowels
	"ア": "a", "イ": "i", "ウ": "u", "エ": "e", "オ": "o",
	// K
	"カ": "ka", "キ": "ki", "ク": "ku", "ケ": "ke", "コ": "ko",
	"キャ": "kya", "キュ": "kyu", "キョ": "kyo",
	// S
	"サ": "sa", "シ": "shi", "ス": "su", "セ": "se", "ソ": "so",
	"シャ": "sha", "シュ": "shu", "シェ": "she", "ショ": "sho",
	// T
	"タ": "ta", "チ": "chi", "ツ": "tsu", "テ": "te", "ト": "to",
	"チャ": "cha", "チュ": "chu", "チェ": "che", "チョ": "cho",
	"ティ": "ti", "トゥ": "tu",
	// N
	"ナ": "na", "ニ": "ni", "ヌ": "nu", "ネ": "ne", "ノ": "no",
	"ニャ": "nya", "ニュ": "nyu", "ニョ": "nyo",
	// H
	"ハ": "ha", "ヒ": "hi", "フ": "fu", "ヘ": "he", "ホ": "ho",
	"ヒャ": "hya", "ヒュ": "hyu", "ヒョ": "hyo",
	"ファ": "fa", "フィ": "fi", "フェ": "fe", "フォ": "fo",
	// M
	"マ": "ma", "ミ": "mi", "ム": "mu", "メ": "me", "モ": "mo",
	"ミャ": "mya", "ミュ": "myu", "ミョ": "myo",
	// Y
	"ヤ": "ya", "ユ": "yu", "ヨ": "yo",
	// R
	"ラ": "ra", "リ": "ri", "ル": "ru", "レ": "re", "ロ": "ro",
	"リャ": "rya", "リュ": "ryu", "リョ": "ryo",
	// W
	"ワ": "wa", "ヰ": "wi", "ヱ": "we", "ヲ": "o",
	"ウィ": "wi", "ウェ": "we", "ウォ": "wo",
	// G
	"ガ": "ga", "ギ": "gi", "グ": "gu", "ゲ": "ge", "ゴ": "go",
	"ギャ": "gya", "ギュ": "gyu", "ギョ": "gyo",
	// Z
	"ザ": "za", "ジ": "ji", "ズ": "zu", "ゼ": "ze", "ゾ": "zo",
	"ジャ": "ja", "ジュ": "ju", "ジェ": "je", "ジョ": "jo",
	// D
	"ダ": "da", "ヂ": "ji", "ヅ": "zu", "デ": "de", "ド": "do",
	"ディ": "di", "ドゥ": "du", "ヂャ": "ja", "ヂュ": "ju", "ヂョ": "jo",
	// B
	"バ": "ba", "ビ": "bi", "ブ": "bu", "ベ": "be", "ボ": "bo",
	"ビャ": "bya", "ビュ": "byu", "ビョ": "byo",
	// P
	"パ": "pa", "ピ": "pi", "プ": "pu", "ペ": "pe", "ポ": "po",
	"ピャ": "pya", "ピュ": "pyu", "ピョ": "pyo",
	// V
	"ヴァ": "va", "ヴィ": "vi", "ヴ": "vu", "ヴェ": "ve", "ヴォ": "vo",
	// Small standalone vowels / rare
	"ァ": "a", "ィ": "i", "ゥ": "u", "ェ": "e", "ォ": "o",
	"ャ": "ya", "ュ": "yu", "ョ": "yo", "ヶ": "ke", "ヵ": "ka"
}

const ToKatakana = (text: string): string => {
	let out = ""
	for (const ch of text) {
		const code = ch.charCodeAt(0)
		// Hiragana U+3041..U+3096 -> Katakana U+30A1..U+30F6
		if ((code >= 0x3041) && (code <= 0x3096)) {
			out += String.fromCharCode(code + 0x60)
		} else {
			out += ch
		}
	}
	return out
}

const SplitKatakanaIntoMorae = (katakana: string): string[] => {
	const chars = Array.from(katakana)
	const morae: string[] = []
	for (let i = 0; i < chars.length; i += 1) {
		const ch = chars[i]
		const next = chars[i + 1]
		if ((next !== undefined) && SmallKanaRegex.test(next) && (`${ch}${next}` in KatakanaToRomajiMap)) {
			morae.push(`${ch}${next}`)
			i += 1
		} else {
			morae.push(ch)
		}
	}
	return morae
}

const MoraeToRomaji = (morae: string[], nextFirstRomaji?: string, prevRomaji?: string): string => {
	let result = ""
	for (let i = 0; i < morae.length; i += 1) {
		const mora = morae[i]
		if (mora === "ッ") {
			const nextMora = morae[i + 1]
			const nextRomaji = (
				(nextMora !== undefined) ? (KatakanaToRomajiMap[nextMora] ?? nextMora)
				: (nextFirstRomaji ?? "")
			)
			const firstChar = nextRomaji.charAt(0).toLowerCase()
			if (/^[bcdfghjklmnpqrstvwxyz]$/.test(firstChar)) {
				result += (firstChar === "c" ? "t" : firstChar)
			} else if (nextFirstRomaji === undefined && morae[i + 1] === undefined) {
				result += "'"
			}
			continue
		}
		if (mora === "ン") {
			const nextMora = morae[i + 1]
			const nextRomaji = (
				(nextMora !== undefined) ? (KatakanaToRomajiMap[nextMora] ?? nextMora)
				: (nextFirstRomaji ?? "")
			)
			result += (/^[aiueoy]/i.test(nextRomaji) ? "n'" : "n")
			continue
		}
		if (mora === "ー") {
			const source = (result.length > 0 ? result : (prevRomaji ?? ""))
			const lastVowel = source.match(/[aiueo]$/i)?.[0]
			if (lastVowel !== undefined) {
				result += lastVowel
			}
			continue
		}
		result += (KatakanaToRomajiMap[mora] ?? mora)
	}
	return result
}

const GetEffectiveKatakana = (token: IpadicFeatures): (string | undefined) => {
	const surface = token.surface_form
	// Particles: use pronunciation for は->ワ, へ->エ, を->オ
	if (token.pos === "助詞") {
		if (surface === "は") return "ワ"
		if (surface === "へ") return "エ"
		if (surface === "を") return "オ"
	}

	if (token.reading !== undefined && token.reading !== "*") {
		// Handle conjunctions/adverbs ending in particle は (e.g. 本当は -> reading=ホントウハ, pron=ホントーワ)
		if (
			surface.endsWith("は")
			&& token.reading.endsWith("ハ")
			&& (token.pronunciation?.endsWith("ワ") === true)
		) {
			return `${token.reading.slice(0, -1)}ワ`
		}
		return token.reading
	}

	if (PureKanaRegex.test(surface)) {
		return ToKatakana(surface)
	}
	return undefined
}

const DistributeMoraeToKanjiRun = (morae: string[], count: number): string[][] => {
	if (count <= 0) return []
	if (count === 1) return [morae]
	if (morae.length === 0) return Array.from({ length: count }, () => [])

	// Step 1: Attach coda morae (ン, ッ, ー) to the preceding mora
	const units: string[][] = []
	for (const mora of morae) {
		if (((mora === "ン") || (mora === "ッ") || (mora === "ー")) && (units.length > 0)) {
			units[units.length - 1].push(mora)
		} else {
			units.push([mora])
		}
	}

	// Step 2: If we still have more units than kanji syllables, attach trailing vowel-extension morae (ウ, イ)
	if (units.length > count) {
		const merged: string[][] = []
		for (const unit of units) {
			if (
				(merged.length > 0)
				&& (unit.length === 1)
				&& ((unit[0] === "ウ") || (unit[0] === "イ"))
				&& ((merged.length + (units.length - units.indexOf(unit))) > count)
			) {
				merged[merged.length - 1].push(unit[0])
			} else {
				merged.push([...unit])
			}
		}
		units.length = 0
		units.push(...merged)
	}

	// Step 3: Distribute units proportionally across the `count` syllables
	const buckets: string[][] = Array.from({ length: count }, () => [])
	if (units.length >= count) {
		// Give each syllable at least 1 unit; extra units go to trailing syllables (or spread evenly)
		const base = Math.floor(units.length / count)
		const extra = (units.length % count)
		let cursor = 0
		for (let i = 0; i < count; i += 1) {
			const take = base + (i >= (count - extra) ? 1 : 0)
			for (let j = 0; j < take; j += 1) {
				buckets[i].push(...units[cursor++])
			}
		}
	} else {
		for (let i = 0; i < units.length; i += 1) {
			buckets[i] = units[i]
		}
	}
	return buckets
}

const AlignTokenMoraeToSyllables = (
	tokenSyllables: SyllableMetadata[],
	katakana: string
): string[][] => {
	// If any syllable is a standalone small kana (e.g. メ | デ | ィ | ア), split compound morae so 1-to-1 kana alignment works
	const hasStandaloneSmallKana = tokenSyllables.some(s => SmallKanaRegex.test(s.Text))
	const morae = (
		hasStandaloneSmallKana
		? Array.from(katakana)
		: SplitKatakanaIntoMorae(katakana)
	)
	const count = tokenSyllables.length
	if (count === 1) {
		return [morae]
	}

	// Build mora sequence per pure-kana syllable, and null for kanji/mixed syllables
	const syllableKana = tokenSyllables.map(s => (
		PureKanaRegex.test(s.Text)
		? (hasStandaloneSmallKana ? Array.from(ToKatakana(s.Text)) : SplitKatakanaIntoMorae(ToKatakana(s.Text)))
		: null
	))

	// Anchor pure-kana syllables onto morae from left to right (and handle kanji runs in between)
	const result: string[][] = Array.from({ length: count }, () => [])

	let sIdx = 0
	let mIdx = 0
	while (sIdx < count) {
		if (syllableKana[sIdx] !== null) {
			const expected = syllableKana[sIdx]!
			// Handle particle は -> ワ mismatch if reading was normalized to ワ
			const slice = morae.slice(mIdx, mIdx + expected.length)
			result[sIdx] = slice.length > 0 ? slice : expected
			mIdx = Math.min(morae.length, mIdx + expected.length)
			sIdx += 1
			continue
		}

		// Find end of contiguous kanji/non-kana run
		const runStart = sIdx
		while ((sIdx < count) && (syllableKana[sIdx] === null)) {
			sIdx += 1
		}
		const runCount = (sIdx - runStart)

		// Find where the next pure-kana syllable (if any) starts in morae
		let runMoraEnd = morae.length
		if (sIdx < count) {
			const nextAnchor = syllableKana[sIdx]!
			// Search from the earliest possible position after at least 1 mora per kanji (if enough morae exist)
			const minSearchStart = Math.min(morae.length, mIdx + runCount)
			let found = -1
			for (let searchFrom of [minSearchStart, mIdx]) {
				for (let pos = searchFrom; pos <= (morae.length - nextAnchor.length); pos += 1) {
					const matches = nextAnchor.every((k, offset) => (
						(morae[pos + offset] === k)
						|| ((k === "ハ") && (morae[pos + offset] === "ワ"))
						|| ((k === "ヘ") && (morae[pos + offset] === "エ"))
						|| ((k === "ヲ") && (morae[pos + offset] === "オ"))
					))
					if (matches) {
						found = pos
						break
					}
				}
				if (found !== -1) break
			}
			if (found !== -1) {
				runMoraEnd = found
			}
		}

		const runMorae = morae.slice(mIdx, runMoraEnd)
		const distributed = DistributeMoraeToKanjiRun(runMorae, runCount)
		for (let i = 0; i < runCount; i += 1) {
			result[runStart + i] = distributed[i]
		}
		mIdx = runMoraEnd
	}

	return result
}

const ShouldJoinNextToken = (nextToken: (IpadicFeatures | undefined)): boolean => {
	if (nextToken === undefined) return false
	if (nextToken.pos === "助動詞") return true
	if (nextToken.pos_detail_1 === "接尾") return true
	if (/^[っッー]/.test(nextToken.surface_form)) return true
	return false
}

export const RomanizeJapaneseSyllables = async (
	syllables: SyllableMetadata[]
): Promise<boolean> => {
	if (syllables.length === 0) {
		return false
	}

	// Build full line text & record each syllable's [start, end) character span
	let fullText = ""
	const spans: Array<{ start: number; end: number; hadExplicitGap: boolean }> = []
	for (let i = 0; i < syllables.length; i += 1) {
		const current = syllables[i]
		const prev = syllables[i - 1]
		let hadExplicitGap = false

		if (prev !== undefined && (prev.IsPartOfWord === false)) {
			const prevLast = prev.Text.charAt(prev.Text.length - 1)
			const currFirst = current.Text.charAt(0)
			if (!JapaneseCharRegex.test(prevLast) || !JapaneseCharRegex.test(currFirst)) {
				fullText += " "
				hadExplicitGap = true
			}
		}

		const start = fullText.length
		fullText += current.Text
		const end = fullText.length
		spans.push({ start, end, hadExplicitGap })
	}

	let tokens: IpadicFeatures[]
	try {
		await KuromojiAnalyzer.init()
		tokens = await KuromojiAnalyzer.parse(fullText)
	} catch (error) {
		console.warn("[BeautifulLyrics] Failed to tokenize Japanese line:", error)
		return false
	}

	if (tokens.length === 0) {
		return false
	}

	// Map each Kuromoji token to its character span and matched syllables
	type MappedToken = {
		token: IpadicFeatures;
		syllableIndices: number[];
		moraBuckets: string[][];
	}
	const mappedTokens: MappedToken[] = []
	let cursor = 0
	for (const token of tokens) {
		const tokenStart = fullText.indexOf(token.surface_form, cursor)
		const start = (tokenStart === -1) ? cursor : tokenStart
		const end = start + token.surface_form.length
		cursor = end

		const syllableIndices: number[] = []
		for (let i = 0; i < spans.length; i += 1) {
			const span = spans[i]
			if ((span.end > start) && (span.start < end)) {
				syllableIndices.push(i)
			}
		}

		if (syllableIndices.length === 0) {
			continue
		}

		const katakana = GetEffectiveKatakana(token)
		if (katakana !== undefined) {
			const tokenSyllables = syllableIndices.map(idx => syllables[idx])
			const moraBuckets = AlignTokenMoraeToSyllables(tokenSyllables, katakana)
			mappedTokens.push({ token, syllableIndices, moraBuckets })
		} else {
			mappedTokens.push({
				token,
				syllableIndices,
				moraBuckets: syllableIndices.map(idx => [syllables[idx].Text])
			})
		}
	}

	// Convert mora buckets to romaji (knowing the next syllable's first romaji for ッ/ン) and update IsPartOfWord
	const flatMoraEntries: Array<{ syllableIndex: number; morae: string[]; isTokenEnd: boolean; joinNextToken: boolean }> = []
	for (let tIdx = 0; tIdx < mappedTokens.length; tIdx += 1) {
		const { syllableIndices, moraBuckets } = mappedTokens[tIdx]
		const nextToken = mappedTokens[tIdx + 1]?.token
		const joinNext = ShouldJoinNextToken(nextToken)

		for (let i = 0; i < syllableIndices.length; i += 1) {
			const isTokenEnd = (i === (syllableIndices.length - 1))
			flatMoraEntries.push({
				syllableIndex: syllableIndices[i],
				morae: moraBuckets[i],
				isTokenEnd,
				joinNextToken: (isTokenEnd && joinNext)
			})
		}
	}

	let prevRomaji = ""
	for (let i = 0; i < flatMoraEntries.length; i += 1) {
		const entry = flatMoraEntries[i]
		const nextEntry = flatMoraEntries[i + 1]
		const nextFirstMora = nextEntry?.morae[0]
		const nextFirstRomaji = (
			(nextFirstMora !== undefined)
			? (KatakanaToRomajiMap[nextFirstMora] ?? nextFirstMora)
			: undefined
		)

		const syllable = syllables[entry.syllableIndex]
		let romaji: string
		if (
			(entry.morae.length === 1)
			&& (nextEntry !== undefined)
			&& (nextEntry.morae.length === 1)
			&& SmallKanaRegex.test(nextEntry.morae[0])
			&& (`${entry.morae[0]}${nextEntry.morae[0]}` in KatakanaToRomajiMap)
		) {
			// Split compound mora (e.g. デ + ィ -> d + i) when LyricsPlus splits small kana into its own syllable
			const combined = KatakanaToRomajiMap[`${entry.morae[0]}${nextEntry.morae[0]}`]
			const nextVowels = KatakanaToRomajiMap[nextEntry.morae[0]] ?? ""
			if (combined.endsWith(nextVowels) && (combined.length > nextVowels.length)) {
				romaji = combined.slice(0, combined.length - nextVowels.length)
			} else {
				romaji = combined
			}
		} else {
			romaji = MoraeToRomaji(entry.morae, nextFirstRomaji, prevRomaji)
		}
		if (romaji.length > 0) {
			syllable.RomanizedText = romaji
			prevRomaji = romaji
		}

		// Group syllables belonging to the same Japanese word (so `bokura`, `kokomade`, `kowakunakatta` join cleanly)
		if (JapaneseCharRegex.test(syllable.Text)) {
			// If the next syllable inside a conjunction token is trailing particle は (e.g. 本当 + は), keep a word gap
			const nextSyllable = (nextEntry !== undefined) ? syllables[nextEntry.syllableIndex] : undefined
			const isBeforeTrailingWaParticle = (
				!entry.isTokenEnd
				&& (nextEntry?.isTokenEnd === true)
				&& (nextSyllable?.Text === "は")
				&& (nextEntry.morae.length === 1)
				&& (nextEntry.morae[0] === "ワ")
			)
			if ((!entry.isTokenEnd && !isBeforeTrailingWaParticle) || entry.joinNextToken) {
				syllable.IsPartOfWord = true
			} else {
				syllable.IsPartOfWord = false
			}
		}
	}

	return true
}

export const RomanizeJapaneseLineText = async (
	text: string
): Promise<(string | undefined)> => {
	try {
		await KuromojiAnalyzer.init()
		const tokens = await KuromojiAnalyzer.parse(text)
		if (tokens.length === 0) {
			return undefined
		}

		const parts: string[] = []
		for (let i = 0; i < tokens.length; i += 1) {
			const token = tokens[i]
			const nextToken = tokens[i + 1]
			const katakana = GetEffectiveKatakana(token)
			const piece = (
				(katakana !== undefined)
				? MoraeToRomaji(
					SplitKatakanaIntoMorae(katakana),
					(() => {
						const nextKana = (nextToken !== undefined) ? GetEffectiveKatakana(nextToken) : undefined
						const nextMora = (nextKana !== undefined) ? SplitKatakanaIntoMorae(nextKana)[0] : undefined
						return (nextMora !== undefined) ? (KatakanaToRomajiMap[nextMora] ?? nextMora) : undefined
					})()
				)
				: token.surface_form
			)

			if (parts.length > 0 && !ShouldJoinNextToken(token) && piece.trim().length > 0 && parts[parts.length - 1].trim().length > 0) {
				parts.push(" ")
			}
			parts.push(piece)
		}

		return parts.join("").replace(/\s+/g, " ").trim()
	} catch (error) {
		console.warn("[BeautifulLyrics] Japanese line romanization failed:", error)
		return undefined
	}
}
