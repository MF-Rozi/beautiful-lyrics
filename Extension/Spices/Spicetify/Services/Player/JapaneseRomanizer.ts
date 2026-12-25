// Shared Types
import type { SyllableMetadata } from "@Universal/Types/Lyrics.ts"
import type { IpadicFeatures } from "npm:@types/kuromoji@^0.1.3"

// Language Analyzer
import * as KuromojiAnalyzer from "./KuromojiAnalyzer.ts"

// Constants
const ZeroWidthRegex = /[\u200B-\u200D\uFEFF\u2060]/g
const JapaneseCharRegex = /[\u3040-\u30ff\u3400-\u9fff\uf900-\ufaff]/
const PureKanaRegex = /^[\u3040-\u309f\u30a0-\u30ffー]+$/
const SmallKanaRegex = /^[ャュョァィゥェォヮゃゅょぁぃぅぇぉゎ]$/
const OpeningBracketRegex = /^[\u300c\u300e\u3010\u3008\u300a\u3014\uff08\uff3b\uff5b(\[{<\u201c\u2018]+$/
const ClosingPunctRegex = /^[\u300d\u300f\u3011\u3009\u300b\u3015\uff09\uff3d\uff5d)\]}>.,!?;:\u3001\u3002\uff01\uff1f\uff0c\uff0e\uff1b\uff1a\u2026\u30fb\u201d\u2019]+$/
const LeadingEllipsisRegex = /^(?:\u2026+|\.{3,})$/
const NumeralBeforeCounterRegex = /[0-9\uff10-\uff19\u4e00\u4e8c\u4e09\u56db\u4e94\u516d\u4e03\u516b\u4e5d\u5341\u767e\u5343\u4e07\u5104\u5146\u3007\u96f6]$/
const BlockedCounterFollowRegex = /^[\u79f0\u524d]/

// Extensible custom reading override dictionary for lyric ateji / non-standard song readings (surface -> katakana)
let CustomJapaneseReadingOverrides: Record<string, string> = {}

export const GetJapaneseReadingOverrides = (): Record<string, string> => ({ ...CustomJapaneseReadingOverrides })

export const SetJapaneseReadingOverrides = (overrides?: Record<string, string> | null): void => {
	CustomJapaneseReadingOverrides = {}
	if (overrides) {
		for (const [surface, reading] of Object.entries(overrides)) {
			if (surface.length > 0 && reading.length > 0) {
				CustomJapaneseReadingOverrides[surface] = ToKatakana(reading)
			}
		}
	}
}

export const AddJapaneseReadingOverride = (surface: string, reading: string): void => {
	if (surface.length > 0 && reading.length > 0) {
		CustomJapaneseReadingOverrides = {
			...CustomJapaneseReadingOverrides,
			[surface]: ToKatakana(reading)
		}
	}
}

export const ClearJapaneseReadingOverrides = (): void => {
	CustomJapaneseReadingOverrides = {}
}

const SmallKanaFallbackVowel: Record<string, string> = {
	"ャ": "a", "ュ": "u", "ョ": "o"
}

const KatakanaToRomajiMap: Record<string, string> = {
	// Basic vowels
	"ア": "a", "イ": "i", "ウ": "u", "エ": "e", "オ": "o",
	"イェ": "ye",
	// K
	"カ": "ka", "キ": "ki", "ク": "ku", "ケ": "ke", "コ": "ko",
	"キャ": "kya", "キュ": "kyu", "キョ": "kyo",
	"クァ": "kwa", "クィ": "kwi", "クェ": "kwe", "クォ": "kwo", "クヮ": "kwa",
	// S
	"サ": "sa", "シ": "shi", "ス": "su", "セ": "se", "ソ": "so",
	"シャ": "sha", "シュ": "shu", "シェ": "she", "ショ": "sho",
	"スィ": "si",
	// T
	"タ": "ta", "チ": "chi", "ツ": "tsu", "テ": "te", "ト": "to",
	"チャ": "cha", "チュ": "chu", "チェ": "che", "チョ": "cho",
	"ツァ": "tsa", "ツィ": "tsi", "ツェ": "tse", "ツォ": "tso",
	"ティ": "ti", "テュ": "tyu", "トゥ": "tu",
	// N
	"ナ": "na", "ニ": "ni", "ヌ": "nu", "ネ": "ne", "ノ": "no",
	"ニャ": "nya", "ニュ": "nyu", "ニョ": "nyo",
	// H
	"ハ": "ha", "ヒ": "hi", "フ": "fu", "ヘ": "he", "ホ": "ho",
	"ヒャ": "hya", "ヒュ": "hyu", "ヒョ": "hyo",
	"ファ": "fa", "フィ": "fi", "フェ": "fe", "フォ": "fo", "フュ": "fyu",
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
	"グァ": "gwa",
	// Z
	"ザ": "za", "ジ": "ji", "ズ": "zu", "ゼ": "ze", "ゾ": "zo",
	"ジャ": "ja", "ジュ": "ju", "ジェ": "je", "ジョ": "jo",
	"ズィ": "zi",
	// D
	"ダ": "da", "ヂ": "ji", "ヅ": "zu", "デ": "de", "ド": "do",
	"ディ": "di", "デュ": "dyu", "ドゥ": "du", "ヂャ": "ja", "ヂュ": "ju", "ヂョ": "jo",
	// B
	"バ": "ba", "ビ": "bi", "ブ": "bu", "ベ": "be", "ボ": "bo",
	"ビャ": "bya", "ビュ": "byu", "ビョ": "byo",
	// P
	"パ": "pa", "ピ": "pi", "プ": "pu", "ペ": "pe", "ポ": "po",
	"ピャ": "pya", "ピュ": "pyu", "ピョ": "pyo",
	// V
	"ヴァ": "va", "ヴィ": "vi", "ヴ": "vu", "ヴェ": "ve", "ヴォ": "vo", "ヴュ": "vyu",
	// Small standalone vowels / rare
	"ァ": "a", "ィ": "i", "ゥ": "u", "ェ": "e", "ォ": "o",
	"ャ": "ya", "ュ": "yu", "ョ": "yo", "ヮ": "wa", "ヶ": "ke", "ヵ": "ka"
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

const MergeDigraphMorae = (morae: string[]): string[] => {
	const merged: string[] = []
	for (let i = 0; i < morae.length; i += 1) {
		const curr = morae[i]
		const next = morae[i + 1]
		if ((next !== undefined) && SmallKanaRegex.test(next) && (`${curr}${next}` in KatakanaToRomajiMap)) {
			merged.push(`${curr}${next}`)
			i += 1
		} else {
			merged.push(curr)
		}
	}
	return merged
}

const SplitKatakanaIntoMorae = (katakana: string): string[] => {
	return MergeDigraphMorae(Array.from(katakana))
}

const MoraEquals = (actual: string, expected: string): boolean => (
	(actual === expected)
	|| ((expected === "ハ") && (actual === "ワ"))
	|| ((expected === "ヘ") && (actual === "エ"))
	|| ((expected === "ヲ") && (actual === "オ"))
)

const NeedsSpaceBetween = (prevText: string, nextText: string, joinNext: boolean): boolean => {
	const prevTrimmed = prevText.trim()
	const nextTrimmed = nextText.trim()
	if (prevTrimmed.length === 0 || nextTrimmed.length === 0) return false
	if (joinNext) return false
	if (OpeningBracketRegex.test(prevTrimmed)) return false
	if (LeadingEllipsisRegex.test(prevTrimmed)) return false
	if (ClosingPunctRegex.test(nextTrimmed)) return false
	return true
}

const MoraeToRomaji = (morae: string[], nextFirstRomaji?: string, prevRomaji?: string): string => {
	const mergedMorae = MergeDigraphMorae(morae)
	let result = ""
	for (let i = 0; i < mergedMorae.length; i += 1) {
		const mora = mergedMorae[i]
		if (mora === "ッ") {
			const nextMora = mergedMorae[i + 1]
			const nextRomaji = (
				(nextMora !== undefined) ? (KatakanaToRomajiMap[nextMora] ?? nextMora)
				: (nextFirstRomaji ?? "")
			)
			const firstChar = nextRomaji.charAt(0).toLowerCase()
			if (/^[bcdfghjklmnpqrstvwxyz]$/.test(firstChar)) {
				result += (firstChar === "c" ? "t" : firstChar)
			} else if (nextFirstRomaji === undefined && mergedMorae[i + 1] === undefined) {
				result += "'"
			}
			continue
		}
		if (mora === "ン") {
			const nextMora = mergedMorae[i + 1]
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
		for (let idx = 0; idx < units.length; idx += 1) {
			const unit = units[idx]
			if (
				(merged.length > 0)
				&& (unit.length === 1)
				&& ((unit[0] === "ウ") || (unit[0] === "イ"))
				&& ((merged.length + (units.length - idx)) > count)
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

	// Anchor pure-kana runs onto morae with exact backtracking so repeated okurigana (e.g. 冷|や|か, 麗|ら|か, 丸|ま|る) aligns properly
	const result: string[][] = Array.from({ length: count }, () => [])
	const failed = new Set<string>()
	const matchesAt = (pos: number, expected: string[]): boolean => {
		if ((pos + expected.length) > morae.length) return false
		for (let offset = 0; offset < expected.length; offset += 1) {
			if (!MoraEquals(morae[pos + offset], expected[offset])) {
				return false
			}
		}
		return true
	}

	const alignExact = (sIdx: number, mIdx: number): boolean => {
		if (sIdx === count) {
			return (mIdx === morae.length)
		}
		const key = `${sIdx}:${mIdx}`
		if (failed.has(key)) {
			return false
		}

		if (syllableKana[sIdx] !== null) {
			let kanaEnd = sIdx
			const runExpected: string[] = []
			while ((kanaEnd < count) && (syllableKana[kanaEnd] !== null)) {
				runExpected.push(...syllableKana[kanaEnd]!)
				kanaEnd += 1
			}
			if (matchesAt(mIdx, runExpected) && alignExact(kanaEnd, mIdx + runExpected.length)) {
				let cursor = mIdx
				for (let i = sIdx; i < kanaEnd; i += 1) {
					const len = syllableKana[i]!.length
					result[i] = morae.slice(cursor, cursor + len)
					cursor += len
				}
				return true
			}
			failed.add(key)
			return false
		}

		// Contiguous kanji/non-kana run
		let kanjiEnd = sIdx
		while ((kanjiEnd < count) && (syllableKana[kanjiEnd] === null)) {
			kanjiEnd += 1
		}
		const runCount = (kanjiEnd - sIdx)

		if (kanjiEnd === count) {
			const distributed = DistributeMoraeToKanjiRun(morae.slice(mIdx), runCount)
			for (let i = 0; i < runCount; i += 1) {
				result[sIdx + i] = distributed[i]
			}
			return true
		}

		let kanaEnd = kanjiEnd
		const nextKanaRun: string[] = []
		while ((kanaEnd < count) && (syllableKana[kanaEnd] !== null)) {
			nextKanaRun.push(...syllableKana[kanaEnd]!)
			kanaEnd += 1
		}

		const maxPos = (morae.length - nextKanaRun.length)
		const minPreferred = Math.min(maxPos + 1, mIdx + runCount)
		const candidatePositions: number[] = []
		for (let pos = minPreferred; pos <= maxPos; pos += 1) {
			if (matchesAt(pos, nextKanaRun)) {
				candidatePositions.push(pos)
			}
		}
		for (let pos = mIdx; pos < minPreferred && pos <= maxPos; pos += 1) {
			if (matchesAt(pos, nextKanaRun)) {
				candidatePositions.push(pos)
			}
		}

		for (const pos of candidatePositions) {
			if (alignExact(kanaEnd, pos + nextKanaRun.length)) {
				const distributed = DistributeMoraeToKanjiRun(morae.slice(mIdx, pos), runCount)
				for (let i = 0; i < runCount; i += 1) {
					result[sIdx + i] = distributed[i]
				}
				let cursor = pos
				for (let i = kanjiEnd; i < kanaEnd; i += 1) {
					const len = syllableKana[i]!.length
					result[i] = morae.slice(cursor, cursor + len)
					cursor += len
				}
				return true
			}
		}

		failed.add(key)
		return false
	}

	if (alignExact(0, 0)) {
		return result
	}

	// Fallback greedy alignment when reading does not match pure-kana syllables verbatim
	let sIdx = 0
	let mIdx = 0
	while (sIdx < count) {
		if (syllableKana[sIdx] !== null) {
			const expected = syllableKana[sIdx]!
			let found = -1
			for (let pos = mIdx; pos <= (morae.length - expected.length); pos += 1) {
				if (matchesAt(pos, expected)) {
					found = pos
					break
				}
			}
			if (found !== -1) {
				result[sIdx] = morae.slice(found, found + expected.length)
				mIdx = found + expected.length
			} else {
				const slice = morae.slice(mIdx, mIdx + expected.length)
				result[sIdx] = slice.length > 0 ? slice : expected
				mIdx = Math.min(morae.length, mIdx + expected.length)
			}
			sIdx += 1
			continue
		}

		const runStart = sIdx
		while ((sIdx < count) && (syllableKana[sIdx] === null)) {
			sIdx += 1
		}
		const runCount = (sIdx - runStart)

		let runMoraEnd = morae.length
		if (sIdx < count) {
			const nextAnchor = syllableKana[sIdx]!
			const minSearchStart = Math.min(morae.length, mIdx + runCount)
			let found = -1
			for (const searchFrom of [minSearchStart, mIdx]) {
				for (let pos = searchFrom; pos <= (morae.length - nextAnchor.length); pos += 1) {
					if (matchesAt(pos, nextAnchor)) {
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

const FillEmptyKanjiRomajiBuckets = (romajis: string[]): string[] => {
	const filled = [...romajis]
	for (let i = 0; i < filled.length; i += 1) {
		if (filled[i].length > 0) continue

		// Prefer borrowing a trailing character from the nearest preceding multi-char bucket
		let donorLeft = -1
		for (let j = i - 1; j >= 0; j -= 1) {
			if (filled[j].length > 1) {
				donorLeft = j
				break
			}
		}
		if (donorLeft !== -1) {
			for (let k = donorLeft; k < i; k += 1) {
				const moved = filled[k].slice(-1)
				filled[k] = filled[k].slice(0, -1)
				filled[k + 1] = `${moved}${filled[k + 1]}`
			}
			continue
		}

		// Otherwise borrow a leading character from the nearest following multi-char bucket
		let donorRight = -1
		for (let j = i + 1; j < filled.length; j += 1) {
			if (filled[j].length > 1) {
				donorRight = j
				break
			}
		}
		if (donorRight !== -1) {
			for (let k = donorRight; k > i; k -= 1) {
				const moved = filled[k].slice(0, 1)
				filled[k] = filled[k].slice(1)
				filled[k - 1] = `${filled[k - 1]}${moved}`
			}
		}
	}
	return filled
}

const ShouldJoinNextToken = (
	nextToken: (IpadicFeatures | undefined),
	prevToken?: (IpadicFeatures | undefined)
): boolean => {
	if (nextToken === undefined) return false
	if (nextToken.pos === "助動詞") return true
	if (nextToken.pos_detail_1 === "接尾") return true
	if ((prevToken?.pos_detail_1 === "数") && (nextToken.pos_detail_1 === "数")) return true
	if (/^[っッー]/.test(nextToken.surface_form)) return true
	return false
}

// Built-in guarded jukujikun overrides confirmed to be mis-split by IPADIC (一|人 -> イチ|ニン, 二|人 -> ニ|ニン)
const GuardedPersonCounterOverrides: Readonly<Record<string, string>> = {
	"一人": "ヒトリ",
	"二人": "フタリ"
}

// Common adverbial 〜に tokens that IPADIC emits as a single adverb token; split for cleaner sing-along spacing
const AdverbNiSplits: Readonly<Record<string, [string, string]>> = {
	"互いに": ["互い", "タガイ"],
	"時に": ["時", "トキ"],
	"共に": ["共", "トモ"],
	"常に": ["常", "ツネ"],
	"遂に": ["遂", "ツイ"]
}

const FindPrevNonWhitespaceToken = (tokens: IpadicFeatures[], beforeIndex: number): (IpadicFeatures | undefined) => {
	for (let j = (beforeIndex - 1); j >= 0; j -= 1) {
		if (tokens[j].surface_form.trim().length > 0) {
			return tokens[j]
		}
	}
	return undefined
}

const FindNextNonWhitespaceToken = (tokens: IpadicFeatures[], afterIndex: number): (IpadicFeatures | undefined) => {
	for (let j = (afterIndex + 1); j < tokens.length; j += 1) {
		if (tokens[j].surface_form.trim().length > 0) {
			return tokens[j]
		}
	}
	return undefined
}

// Merge mis-split jukujikun and custom ateji overrides on the full-line Kuromoji token stream
const ApplyJapaneseReadingOverrides = (tokens: IpadicFeatures[]): IpadicFeatures[] => {
	if (tokens.length === 0) return tokens

	const hasCustom = (Object.keys(CustomJapaneseReadingOverrides).length > 0)
	const merged: IpadicFeatures[] = []

	for (let i = 0; i < tokens.length; i += 1) {
		const token = tokens[i]

		// 1. Custom lyric ateji overrides (longest match across 1..4 contiguous non-whitespace tokens)
		if (hasCustom && (token.surface_form.trim().length > 0)) {
			let matchedLen = 0
			let matchedSurface = ""
			let matchedReading = ""
			let combined = ""
			for (let span = 0; (span < 4) && ((i + span) < tokens.length); span += 1) {
				const part = tokens[i + span]
				if (part.surface_form.trim().length === 0) break
				combined += part.surface_form
				const overrideReading = CustomJapaneseReadingOverrides[combined]
				if (overrideReading !== undefined) {
					matchedLen = (span + 1)
					matchedSurface = combined
					matchedReading = overrideReading
				}
			}
			if (matchedLen > 0) {
				merged.push({
					...token,
					surface_form: matchedSurface,
					reading: matchedReading,
					pronunciation: matchedReading,
					pos: "名詞",
					pos_detail_1: "一般"
				})
				i += (matchedLen - 1)
				continue
			}
		}

		// 2. Built-in guarded 一人/二人 merge (only when IPADIC split 一|人 or 二|人 directly)
		const next = tokens[i + 1]
		if (next !== undefined) {
			const pairSurface = `${token.surface_form}${next.surface_form}`
			const guardedReading = GuardedPersonCounterOverrides[pairSurface]
			if (guardedReading !== undefined) {
				const prevNonSpace = FindPrevNonWhitespaceToken(tokens, i)
				const nextNonSpace = FindNextNonWhitespaceToken(tokens, i + 1)
				const blockedBefore = (
					(prevNonSpace !== undefined)
					&& (tokens[i - 1]?.surface_form.trim().length !== 0)
					&& NumeralBeforeCounterRegex.test(prevNonSpace.surface_form)
				)
				const blockedAfter = (
					(nextNonSpace !== undefined)
					&& (tokens[i + 2]?.surface_form.trim().length !== 0)
					&& BlockedCounterFollowRegex.test(nextNonSpace.surface_form)
				)
				if (!blockedBefore && !blockedAfter) {
					merged.push({
						...token,
						surface_form: pairSurface,
						reading: guardedReading,
						pronunciation: guardedReading,
						pos: "名詞",
						pos_detail_1: "一般"
					})
					i += 1
					continue
				}
			}
		}

		// 3. Split common 〜に adverb tokens (e.g. 互いに -> 互い + に => "tagai ni", 時に -> 時 + に => "toki ni")
		const adverbSplit = AdverbNiSplits[token.surface_form]
		if ((adverbSplit !== undefined) && (token.pos === "副詞")) {
			const [stemSurface, stemReading] = adverbSplit
			merged.push(
				{
					...token,
					surface_form: stemSurface,
					reading: stemReading,
					pronunciation: stemReading
				},
				{
					...token,
					surface_form: "に",
					reading: "ニ",
					pronunciation: "ニ",
					pos: "助詞",
					pos_detail_1: "格助詞"
				}
			)
			continue
		}

		merged.push(token)
	}

	return merged
}

export const RomanizeJapaneseSyllables = async (
	syllables: SyllableMetadata[],
	onTransientFailure?: () => void
): Promise<boolean> => {
	try {
		if (syllables.length === 0) {
			return false
		}

		// Build full line text (stripping zero-width chars) & record each syllable's [start, end) character span
		let fullText = ""
		type SyllableSpan = {
			start: number;
			end: number;
			cleaned: string;
			isZeroWidthOnly: boolean;
			isWhitespaceOnly: boolean;
			hadExplicitGap: boolean;
		}
		const spans: SyllableSpan[] = []
		let lastNonEmptyIdx = -1
		let pendingWhitespaceGap = false

		for (let i = 0; i < syllables.length; i += 1) {
			const current = syllables[i]
			const cleaned = current.Text.replace(ZeroWidthRegex, "")
			const isZeroWidthOnly = (cleaned.length === 0)
			const isWhitespaceOnly = (!isZeroWidthOnly && /^\s+$/.test(cleaned))

			if (isZeroWidthOnly) {
				spans.push({
					start: fullText.length,
					end: fullText.length,
					cleaned: "",
					isZeroWidthOnly: true,
					isWhitespaceOnly: false,
					hadExplicitGap: false
				})
				continue
			}

			if (isWhitespaceOnly) {
				if ((fullText.length > 0) && !fullText.endsWith(" ")) {
					fullText += " "
				}
				pendingWhitespaceGap = true
				spans.push({
					start: fullText.length,
					end: fullText.length,
					cleaned: "",
					isZeroWidthOnly: false,
					isWhitespaceOnly: true,
					hadExplicitGap: true
				})
				continue
			}

			let hadExplicitGap = pendingWhitespaceGap
			if (!pendingWhitespaceGap && (lastNonEmptyIdx >= 0)) {
				const prevSyllable = syllables[lastNonEmptyIdx]
				const prevCleaned = spans[lastNonEmptyIdx].cleaned
				if (prevSyllable.IsPartOfWord === false) {
					const prevLast = prevCleaned.charAt(prevCleaned.length - 1)
					const currFirst = cleaned.charAt(0)
					if (
						!OpeningBracketRegex.test(prevLast)
						&& !LeadingEllipsisRegex.test(prevCleaned)
						&& !ClosingPunctRegex.test(currFirst)
						&& (!JapaneseCharRegex.test(prevLast) || !JapaneseCharRegex.test(currFirst))
					) {
						fullText += " "
						hadExplicitGap = true
					}
				}
			}
			pendingWhitespaceGap = false

			const start = fullText.length
			fullText += cleaned
			const end = fullText.length
			spans.push({
				start,
				end,
				cleaned,
				isZeroWidthOnly: false,
				isWhitespaceOnly: false,
				hadExplicitGap
			})
			lastNonEmptyIdx = i
		}

		if (fullText.trim().length === 0) {
			return false
		}

		let tokens: IpadicFeatures[]
		try {
			await KuromojiAnalyzer.init()
			tokens = ApplyJapaneseReadingOverrides(await KuromojiAnalyzer.parse(fullText))
		} catch (error) {
			console.warn("[BeautifulLyrics] Failed to tokenize Japanese line:", error)
			onTransientFailure?.()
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
			isRaw: boolean;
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
				if (span.isZeroWidthOnly || span.isWhitespaceOnly) continue
				if ((span.end > start) && (span.start < end)) {
					syllableIndices.push(i)
				}
			}

			if (syllableIndices.length === 0) {
				continue
			}

			const katakana = GetEffectiveKatakana(token)
			if (katakana !== undefined) {
				const tokenSyllables = syllableIndices.map(idx => ({ ...syllables[idx], Text: spans[idx].cleaned }))
				const moraBuckets = AlignTokenMoraeToSyllables(tokenSyllables, katakana)
				mappedTokens.push({ token, syllableIndices, moraBuckets, isRaw: false })
			} else {
				mappedTokens.push({
					token,
					syllableIndices,
					moraBuckets: syllableIndices.map(idx => {
						const span = spans[idx]
						const overlapStart = Math.max(span.start, start) - span.start
						const overlapEnd = Math.min(span.end, end) - span.start
						const overlapText = span.cleaned.slice(overlapStart, overlapEnd)
						return overlapText.length > 0 ? [overlapText] : []
					}),
					isRaw: true
				})
			}
		}

		const didRomanize = mappedTokens.some(t => !t.isRaw)
		if (!didRomanize) {
			return false
		}

		// Convert mora buckets to romaji (knowing the next syllable's first romaji for ッ/ン) and update IsPartOfWord
		type FlatMoraEntry = {
			tokenIndex: number;
			syllableIndex: number;
			morae: string[];
			isRaw: boolean;
			isTokenEnd: boolean;
			joinNextToken: boolean;
			tokenSurface: string;
			romaji: string;
		}
		const flatMoraEntries: FlatMoraEntry[] = []
		for (let tIdx = 0; tIdx < mappedTokens.length; tIdx += 1) {
			const { token, syllableIndices, moraBuckets, isRaw } = mappedTokens[tIdx]
			const nextMapped = mappedTokens[tIdx + 1]
			const nextToken = nextMapped?.token
			const nextStartsAfterGap = (
				(nextMapped !== undefined)
				&& (spans[nextMapped.syllableIndices[0]]?.hadExplicitGap === true)
			)
			const joinNext = (!nextStartsAfterGap && ShouldJoinNextToken(nextToken, token))

			for (let i = 0; i < syllableIndices.length; i += 1) {
				const isTokenEnd = (i === (syllableIndices.length - 1))
				flatMoraEntries.push({
					tokenIndex: tIdx,
					syllableIndex: syllableIndices[i],
					morae: moraBuckets[i],
					isRaw,
					isTokenEnd,
					joinNextToken: (isTokenEnd && joinNext),
					tokenSurface: token.surface_form,
					romaji: ""
				})
			}
		}

		let prevRomaji = ""
		let nextOverrideRomaji: (string | undefined) = undefined
		for (let i = 0; i < flatMoraEntries.length; i += 1) {
			const entry = flatMoraEntries[i]
			const nextEntry = flatMoraEntries[i + 1]
			let nextFirstRomaji: (string | undefined) = undefined
			if (nextEntry !== undefined && !nextEntry.isRaw && nextEntry.morae.length > 0) {
				const nextMergedFirst = MergeDigraphMorae(nextEntry.morae)[0]
				if (nextMergedFirst !== undefined) {
					nextFirstRomaji = (KatakanaToRomajiMap[nextMergedFirst] ?? nextMergedFirst)
				}
			}

			let romaji: string
			if (nextOverrideRomaji !== undefined) {
				romaji = nextOverrideRomaji
				nextOverrideRomaji = undefined
			} else if (entry.isRaw) {
				romaji = entry.morae.join("")
			} else {
				const lastMora = entry.morae[entry.morae.length - 1]
				const nextFirstMora = nextEntry?.morae[0]
				if (
					(lastMora !== undefined)
					&& (nextEntry !== undefined)
					&& !nextEntry.isRaw
					&& (nextEntry.morae.length === 1)
					&& (nextFirstMora !== undefined)
					&& SmallKanaRegex.test(nextFirstMora)
					&& SmallKanaRegex.test(syllables[nextEntry.syllableIndex].Text)
					&& (`${lastMora}${nextFirstMora}` in KatakanaToRomajiMap)
				) {
					// Split compound mora (e.g. シ + ャ -> sh + a, チ + ョ -> ch + o, デ + ィ -> d + i)
					const prefixRomaji = (
						entry.morae.length > 1
						? MoraeToRomaji(entry.morae.slice(0, -1), KatakanaToRomajiMap[`${lastMora}${nextFirstMora}`], prevRomaji)
						: ""
					)
					const combined = KatakanaToRomajiMap[`${lastMora}${nextFirstMora}`]
					const nextSuffix = KatakanaToRomajiMap[nextFirstMora] ?? ""
					const fallbackVowel = SmallKanaFallbackVowel[nextFirstMora]
					if (combined.endsWith(nextSuffix) && (combined.length > nextSuffix.length)) {
						romaji = `${prefixRomaji}${combined.slice(0, combined.length - nextSuffix.length)}`
						nextOverrideRomaji = nextSuffix
					} else if (
						(fallbackVowel !== undefined)
						&& combined.endsWith(fallbackVowel)
						&& (combined.length > fallbackVowel.length)
					) {
						romaji = `${prefixRomaji}${combined.slice(0, combined.length - fallbackVowel.length)}`
						nextOverrideRomaji = fallbackVowel
					} else {
						romaji = `${prefixRomaji}${combined}`
					}
				} else {
					romaji = MoraeToRomaji(entry.morae, nextFirstRomaji, prevRomaji)
				}
			}

			entry.romaji = romaji
			if (!entry.isRaw && romaji.length > 0) {
				prevRomaji = romaji
			}
		}

		// Prevent empty mora buckets inside a multi-syllable kanji token (e.g. 百|舌|鳥 -> mo|z|u) from leaking raw kanji
		let entryStart = 0
		while (entryStart < flatMoraEntries.length) {
			const tokenIndex = flatMoraEntries[entryStart].tokenIndex
			let entryEnd = entryStart + 1
			while ((entryEnd < flatMoraEntries.length) && (flatMoraEntries[entryEnd].tokenIndex === tokenIndex)) {
				entryEnd += 1
			}
			const tokenEntries = flatMoraEntries.slice(entryStart, entryEnd)
			if (!tokenEntries[0].isRaw && tokenEntries.length > 1 && tokenEntries.some(e => e.romaji.length === 0)) {
				const filled = FillEmptyKanjiRomajiBuckets(tokenEntries.map(e => e.romaji))
				for (let k = 0; k < tokenEntries.length; k += 1) {
					tokenEntries[k].romaji = filled[k]
				}
			}
			entryStart = entryEnd
		}

		// Accumulate romaji per syllable (avoiding multi-token overwrites like 君は -> wa or 世界！ -> ！)
		const accumulated = new Map<number, { text: string; lastSurface: string; lastJoinNext: boolean }>()
		const touchedSyllables = new Set<number>()
		for (let i = 0; i < flatMoraEntries.length; i += 1) {
			const entry = flatMoraEntries[i]
			const nextEntry = flatMoraEntries[i + 1]
			const syllable = syllables[entry.syllableIndex]
			touchedSyllables.add(entry.syllableIndex)

			if (entry.romaji.length > 0) {
				const existing = accumulated.get(entry.syllableIndex)
				if (existing === undefined) {
					accumulated.set(entry.syllableIndex, {
						text: entry.romaji,
						lastSurface: entry.tokenSurface,
						lastJoinNext: entry.joinNextToken
					})
				} else {
					const joinCurrent = (existing.lastJoinNext || ShouldJoinNextToken(mappedTokens[entry.tokenIndex]?.token))
					const addSpace = NeedsSpaceBetween(existing.lastSurface, entry.tokenSurface, joinCurrent)
					existing.text += `${addSpace ? " " : ""}${entry.romaji}`
					existing.lastSurface = entry.tokenSurface
					existing.lastJoinNext = entry.joinNextToken
				}
			}

			// Group syllables belonging to the same Japanese word (so `bokura`, `futari`, `kokomade` join cleanly)
			const syllableTrimmed = spans[entry.syllableIndex].cleaned.trim()
			const nextSyllable = (nextEntry !== undefined) ? syllables[nextEntry.syllableIndex] : undefined
			const nextCleanedTrimmed = (nextEntry !== undefined) ? spans[nextEntry.syllableIndex].cleaned.trim() : ""
			const isBeforeClosingPunct = (
				(nextSyllable !== undefined)
				&& ClosingPunctRegex.test(nextCleanedTrimmed)
			)
			const isOpeningBracket = OpeningBracketRegex.test(syllableTrimmed)
			const isLeadingEllipsis = LeadingEllipsisRegex.test(syllableTrimmed)
			if (JapaneseCharRegex.test(syllableTrimmed) || isOpeningBracket || isLeadingEllipsis || (ClosingPunctRegex.test(syllableTrimmed) && isBeforeClosingPunct)) {
				// If the next syllable inside a conjunction token is trailing particle は (e.g. 本当 + は), keep a word gap
				const isBeforeTrailingWaParticle = (
					!entry.isTokenEnd
					&& (nextEntry?.isTokenEnd === true)
					&& (nextCleanedTrimmed === "は")
					&& (nextEntry.morae.length === 1)
					&& (nextEntry.morae[0] === "ワ")
				)
				if ((!entry.isTokenEnd && !isBeforeTrailingWaParticle) || entry.joinNextToken || isBeforeClosingPunct || isOpeningBracket || isLeadingEllipsis) {
					syllable.IsPartOfWord = true
				} else {
					syllable.IsPartOfWord = false
				}
			}
		}

		for (let i = 0; i < spans.length; i += 1) {
			if (spans[i].isZeroWidthOnly || spans[i].isWhitespaceOnly) {
				syllables[i].RomanizedText = ""
				syllables[i].IsPartOfWord = true
			}
		}

		for (const idx of touchedSyllables) {
			const acc = accumulated.get(idx)
			if (acc !== undefined) {
				syllables[idx].RomanizedText = acc.text
			} else if (JapaneseCharRegex.test(spans[idx].cleaned)) {
				// Ensure kanji/kana syllable does not stay unset when token had no usable chars left
				syllables[idx].RomanizedText = ""
			}
		}

		return true
	} catch (error) {
		console.warn("[BeautifulLyrics] Unexpected Japanese syllable romanization failure:", error)
		return false
	}
}

export const RomanizeJapaneseLineText = async (
	text: string,
	onTransientFailure?: () => void
): Promise<(string | undefined)> => {
	try {
		const cleanedText = text.replace(ZeroWidthRegex, "")
		if (cleanedText.trim().length === 0) {
			return undefined
		}

		try {
			await KuromojiAnalyzer.init()
		} catch (error) {
			console.warn("[BeautifulLyrics] Failed to initialize Kuromoji:", error)
			onTransientFailure?.()
			return undefined
		}

		let tokens: IpadicFeatures[]
		try {
			tokens = ApplyJapaneseReadingOverrides(await KuromojiAnalyzer.parse(cleanedText))
		} catch (error) {
			console.warn("[BeautifulLyrics] Failed to tokenize Japanese line text:", error)
			onTransientFailure?.()
			return undefined
		}

		if (tokens.length === 0) {
			return undefined
		}

		const parts: string[] = []
		let prevSurface = ""
		let prevToken: (IpadicFeatures | undefined) = undefined
		let hadWhitespaceBefore = false
		let prevRomaji = ""
		for (let i = 0; i < tokens.length; i += 1) {
			const token = tokens[i]
			if (token.surface_form.trim().length === 0) {
				hadWhitespaceBefore = true
				continue
			}

			// Peek past whitespace tokens so ッ/ン still see the next real token's onset
			let nextNonSpaceToken: (IpadicFeatures | undefined) = undefined
			for (let j = i + 1; j < tokens.length; j += 1) {
				if (tokens[j].surface_form.trim().length > 0) {
					nextNonSpaceToken = tokens[j]
					break
				}
			}

			const katakana = GetEffectiveKatakana(token)
			const piece = (
				(katakana !== undefined)
				? MoraeToRomaji(
					SplitKatakanaIntoMorae(katakana),
					(() => {
						const nextKana = (nextNonSpaceToken !== undefined) ? GetEffectiveKatakana(nextNonSpaceToken) : undefined
						const nextMora = (nextKana !== undefined) ? SplitKatakanaIntoMorae(nextKana)[0] : undefined
						return (nextMora !== undefined) ? (KatakanaToRomajiMap[nextMora] ?? nextMora) : undefined
					})(),
					prevRomaji
				)
				: token.surface_form
			)

			if (piece.trim().length === 0) {
				continue
			}
			const joinWithPrev = (!hadWhitespaceBefore && ShouldJoinNextToken(token, prevToken))
			if (parts.length > 0 && NeedsSpaceBetween(prevSurface, token.surface_form, joinWithPrev)) {
				parts.push(" ")
			}
			parts.push(piece)
			prevSurface = token.surface_form
			prevToken = token
			hadWhitespaceBefore = false
			if (katakana !== undefined && piece.length > 0) {
				prevRomaji = piece
			}
		}

		return parts.join("").replace(/\s+/g, " ").trim()
	} catch (error) {
		console.warn("[BeautifulLyrics] Japanese line romanization failed:", error)
		return undefined
	}
}
