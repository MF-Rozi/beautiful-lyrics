// Build & run regression tests for Korean & Japanese romanization (matching Spicetify's browser bundle)
import * as esbuild from "npm:esbuild@^0.20.2"
import { denoPlugins } from "jsr:@luca/esbuild-deno-loader@^0.10.3"
import { join, fromFileUrl } from "jsr:@std/path@^0.225.2"

const extensionDir = join(fromFileUrl(import.meta.url), "../..")

const testSource = `
import Aromanize, {
	RomanizeKoreanSyllables,
	AddKoreanCustomDictionary,
	ClearKoreanCustomDictionary
} from "${extensionDir}/Spices/Spicetify/Services/Player/Aromanize.ts"
import {
	RomanizeJapaneseLineText,
	RomanizeJapaneseSyllables,
	AddJapaneseReadingOverride,
	ClearJapaneseReadingOverrides
} from "${extensionDir}/Spices/Spicetify/Services/Player/JapaneseRomanizer.ts"
import {
	ROMANIZER_VERSION,
	TransformProviderLyrics
} from "${extensionDir}/Spices/Spicetify/Services/Player/LyricUtilities.ts"

const RenderSyllables = (syllables) => {
	let out = ""
	for (let i = 0; i < syllables.length; i += 1) {
		const s = syllables[i]
		const txt = (s.RomanizedText !== undefined) ? s.RomanizedText : s.Text
		if (txt.length === 0) continue
		out += txt
		if (!s.IsPartOfWord) {
			let hasMore = false
			for (let j = i + 1; j < syllables.length; j += 1) {
				const nt = (syllables[j].RomanizedText !== undefined) ? syllables[j].RomanizedText : syllables[j].Text
				if (nt.length > 0) { hasMore = true; break }
			}
			if (hasMore) out += " "
		}
	}
	return out
}

const MakeSyllables = (parts, flags) =>
	parts.map((Text, i) => ({
		Text,
		StartTime: i * 0.5,
		EndTime: (i + 1) * 0.5,
		IsPartOfWord: flags ? flags[i] : (i < parts.length - 1 && parts[i + 1] !== " " && Text !== " ")
	}))

let passed = 0
let failed = 0
const Check = (label, actual, expected) => {
	const ok = (actual === expected)
	if (ok) passed += 1
	else failed += 1
	console.log(\`\${ok ? "PASS" : "FAIL"} | \${label} => \${JSON.stringify(actual)}\${ok ? "" : \` (expected \${JSON.stringify(expected)})\`}\`)
}

// Version sanity check
Check("ROMANIZER_VERSION >= 7", ROMANIZER_VERSION >= 7, true)

// Korean line-synced
Check("KR line: 정신을 놓고 널", Aromanize("정신을 놓고 널"), "jeongsineul noko neol")
Check("KR line: 짓밟고", Aromanize("짓밟고"), "jitbapgo")
Check("KR line: 칼을 새겨놔", Aromanize("칼을 새겨놔"), "kareul saegyeonwa")
Check("KR line: 같이 해줘", Aromanize("같이 해줘"), "gachi haejwo")
Check("KR line: 좋아해", Aromanize("좋아해"), "joahae")
Check("KR line: 없는 길", Aromanize("없는 길"), "eomneun gil")
Check("KR+EN line: Hello 정신을 놓고 world!", Aromanize("Hello 정신을 놓고 world!"), "Hello jeongsineul noko world!")
Check("KR zero-width: 놓\\\\u200B고", Aromanize("놓\\u200B고"), "noko")
Check("Pure EN line", Aromanize("Hello World! I'm singing 123."), "Hello World! I'm singing 123.")

AddKoreanCustomDictionary({ "나뭇잎": "namunnip" })
Check("KR customDictionary: 나뭇잎", Aromanize("나뭇잎"), "namunnip")
ClearKoreanCustomDictionary()

// Korean split karaoke syllables
{
	const segs = MakeSyllables(["정", "신", "을", " ", "놓", "고", " ", "널"], [false, false, false, false, false, false, false, false])
	RomanizeKoreanSyllables(segs)
	Check("KR split (explicit spaces): 정신을 놓고 널", RenderSyllables(segs), "jeongsineul noko neol")
}
{
	const segs = MakeSyllables(["정", "신", "을", "놓", "고", "널"], [true, true, false, true, false, false])
	RomanizeKoreanSyllables(segs)
	Check("KR split (IsPartOfWord): 정신을 놓고 널", RenderSyllables(segs), "jeongsineul noko neol")
}
{
	const segs = MakeSyllables(["짓", "밟", "고"], [true, true, false])
	RomanizeKoreanSyllables(segs)
	Check("KR split: 짓밟고", RenderSyllables(segs), "jitbapgo")
}
{
	const segs = MakeSyllables(["칼", "을", " ", "새", "겨", "놔"], [false, false, false, false, false, false])
	RomanizeKoreanSyllables(segs)
	Check("KR split: 칼을 새겨놔", RenderSyllables(segs), "kareul saegyeonwa")
}
{
	const segs = MakeSyllables(["Hello", " ", "정", "신", "을", " ", "놓", "고", " ", "world!"], [false, false, false, false, false, false, false, false, false, false])
	RomanizeKoreanSyllables(segs)
	Check("KR+EN split: Hello 정신을 놓고 world!", RenderSyllables(segs), "Hello jeongsineul noko world!")
}

// Japanese line-synced
Check("JP line: いつしか 二人", await RomanizeJapaneseLineText("いつしか 二人"), "itsushika futari")
Check("JP line: 一人", await RomanizeJapaneseLineText("一人"), "hitori")
Check("JP guard: 十一人", await RomanizeJapaneseLineText("十一人"), "juuichinin")
Check("JP guard: 十二人", await RomanizeJapaneseLineText("十二人"), "juuninin")
Check("JP guard: 二十一人", await RomanizeJapaneseLineText("二十一人"), "nijuuichinin")
Check("JP guard: 一人称", await RomanizeJapaneseLineText("一人称"), "ichininshou")
Check("JP guard: 二人称", await RomanizeJapaneseLineText("二人称"), "nininshou")
Check("JP guard: 一人前", await RomanizeJapaneseLineText("一人前"), "ichininmae")
Check("JP line: 互いに 響く", await RomanizeJapaneseLineText("互いに 響く"), "tagai ni hibiku")
Check("JP line: 時に 激しく", await RomanizeJapaneseLineText("時に 激しく"), "toki ni hageshiku")
Check("JP line: 共に 歩む", await RomanizeJapaneseLineText("共に 歩む"), "tomo ni ayumu")
Check("JP line: …も増える", await RomanizeJapaneseLineText("…も増える"), "…mo fueru")
Check("JP zero-width line: 二\\\\u200B人", await RomanizeJapaneseLineText("二\\u200B人"), "futari")

AddJapaneseReadingOverride("運命", "サダメ")
Check("JP custom ateji: 運命", await RomanizeJapaneseLineText("運命"), "sadame")
ClearJapaneseReadingOverrides()

// Japanese split karaoke syllables
{
	const segs = MakeSyllables(["いつ", "しか", " ", "二", "人"], [true, false, false, true, false])
	await RomanizeJapaneseSyllables(segs)
	Check("JP split (with space): いつしか 二人", RenderSyllables(segs), "itsushika futari")
	Check("JP split pow[3] (二) === true", segs[3].IsPartOfWord, true)
	Check("JP split pow[4] (人) === false", segs[4].IsPartOfWord, false)
}
{
	const segs = MakeSyllables(["互", "い", "に", "響", "く"], [true, true, false, true, false])
	await RomanizeJapaneseSyllables(segs)
	Check("JP split: 互|い|に 響|く", RenderSyllables(segs), "tagai ni hibiku")
}
{
	const segs = MakeSyllables(["時", "に", "激", "しく"], [true, false, true, false])
	await RomanizeJapaneseSyllables(segs)
	Check("JP split: 時|に 激|しく", RenderSyllables(segs), "toki ni hageshiku")
}
{
	const segs = MakeSyllables(["二", "\\u200B", "人"], [true, true, false])
	await RomanizeJapaneseSyllables(segs)
	Check("JP split zero-width token: 二|\\\\u200B|人", RenderSyllables(segs), "futari")
}
{
	const segs = MakeSyllables(["…", "も", "増", "える"], [true, false, true, false])
	await RomanizeJapaneseSyllables(segs)
	Check("JP split: …も増える", RenderSyllables(segs), "…mo fueru")
}

// Mixed JP+KR+EN & Pure EN through TransformProviderLyrics
{
	const lineLyrics = await TransformProviderLyrics({
		Type: "Line",
		StartTime: 0,
		EndTime: 10,
		Content: [
			{ Type: "Vocal", OppositeAligned: false, StartTime: 0, EndTime: 3, Text: "いつしか 二人 정신을 놓고 Hello World!" },
			{ Type: "Vocal", OppositeAligned: false, StartTime: 3, EndTime: 6, Text: "Pure English stays Untouched 123" }
		]
	})
	const v0 = lineLyrics.Type === "Line" && lineLyrics.Content[0].Type === "Vocal" ? lineLyrics.Content[0] : undefined
	const v1 = lineLyrics.Type === "Line" && lineLyrics.Content[1].Type === "Vocal" ? lineLyrics.Content[1] : undefined
	Check("Transform Line JP+KR+EN", v0?.RomanizedText, "itsushika futari jeongsineul noko Hello World!")
	Check("Transform Line Pure EN untouched", v1?.RomanizedText, undefined)
}
{
	const sylLyrics = await TransformProviderLyrics({
		Type: "Syllable",
		StartTime: 0,
		EndTime: 10,
		Content: [
			{
				Type: "Vocal",
				OppositeAligned: false,
				Lead: {
					StartTime: 0,
					EndTime: 5,
					Syllables: MakeSyllables(["いつ", "しか", " ", "二", "人", " ", "정", "신", "을", " ", "놓", "고", " ", "Hello", " ", "World!"], [true, false, false, true, false, false, true, true, false, false, true, false, false, false, false, false])
				}
			}
		]
	})
	const lead = sylLyrics.Type === "Syllable" && sylLyrics.Content[0].Type === "Vocal" ? sylLyrics.Content[0].Lead.Syllables : []
	Check("Transform Syllable JP+KR+EN", RenderSyllables(lead), "itsushika futari jeongsineul noko Hello World!")
}

// Chinese Pinyin separator tests (Line & Syllable)
{
	const zhLines = await TransformProviderLyrics({
		Type: "Line",
		StartTime: 0,
		EndTime: 25,
		Content: [
			{ Type: "Vocal", OppositeAligned: false, StartTime: 0, EndTime: 5, Text: "月亮代表我的心" },
			{ Type: "Vocal", OppositeAligned: false, StartTime: 5, EndTime: 10, Text: "營造浪漫的約會 不害怕搞砸一切" },
			{ Type: "Vocal", OppositeAligned: false, StartTime: 10, EndTime: 15, Text: "別用離開教我 失去的人最重要" },
			{ Type: "Vocal", OppositeAligned: false, StartTime: 15, EndTime: 20, Text: "你，好不好？" },
			{ Type: "Vocal", OppositeAligned: false, StartTime: 20, EndTime: 25, Text: "愛你 forever 一直" }
		]
	})
	const getLineRom = (idx) => (zhLines.Type === "Line" && zhLines.Content[idx]?.Type === "Vocal" ? zhLines.Content[idx].RomanizedText : undefined)
	Check("ZH line: 月亮代表我的心", getLineRom(0), "yuè-liàng-dài-biǎo-wǒ-de-xīn")
	Check("ZH line: 營造浪漫的約會 不害怕搞砸一切", getLineRom(1), "yíng-zào-làng-màn-de-yuē-huì bù-hài-pà-gǎo-zá-yī-qiē")
	Check("ZH line: 別用離開教我 失去的人最重要", getLineRom(2), "bié-yòng-lí-kāi-jiào-wǒ shī-qù-de-rén-zuì-zhòng-yào")
	Check("ZH line punct: 你，好不好？", getLineRom(3), "nǐ，hǎo-bù-hǎo？")
	Check("ZH line EN mix: 愛你 forever 一直", getLineRom(4), "ài-nǐ forever yī-zhí")
}
{
	const zhSylSpace = await TransformProviderLyrics({
		Type: "Syllable",
		StartTime: 0,
		EndTime: 10,
		Content: [
			{
				Type: "Vocal",
				OppositeAligned: false,
				Lead: {
					StartTime: 0,
					EndTime: 5,
					Syllables: MakeSyllables(["約", "會", " ", "不", "害", "怕"], [false, false, false, false, false, false])
				}
			},
			{
				Type: "Vocal",
				OppositeAligned: false,
				Lead: {
					StartTime: 5,
					EndTime: 10,
					Syllables: MakeSyllables(["約", "會", "不", "害", "怕"], [true, false, true, true, false])
				}
			}
		]
	})
	const s0 = zhSylSpace.Type === "Syllable" && zhSylSpace.Content[0].Type === "Vocal" ? zhSylSpace.Content[0].Lead.Syllables : []
	const s1 = zhSylSpace.Type === "Syllable" && zhSylSpace.Content[1].Type === "Vocal" ? zhSylSpace.Content[1].Lead.Syllables : []
	Check("ZH split (explicit space): 約|會| |不|害|怕", RenderSyllables(s0), "yuē-huì bù-hài-pà")
	Check("ZH split (explicit space) 會 has no trailing -", s0[1]?.RomanizedText, "huì")
	Check("ZH split (explicit space) 不 has no leading -", s0[3]?.RomanizedText, "bù-")
	Check("ZH split (IsPartOfWord break): 約|會 / 不|害|怕", RenderSyllables(s1), "yuē-huì bù-hài-pà")
	Check("ZH split (IsPartOfWord break) 會 has no trailing -", s1[1]?.RomanizedText, "huì")
	Check("ZH split (IsPartOfWord break) 不 has no leading -", s1[2]?.RomanizedText, "bù-")
}
{
	const zhSylMix = await TransformProviderLyrics({
		Type: "Syllable",
		StartTime: 0,
		EndTime: 10,
		Content: [
			{
				Type: "Vocal",
				OppositeAligned: false,
				Lead: {
					StartTime: 0,
					EndTime: 5,
					Syllables: MakeSyllables(["你", "，", "好", "不", "好", "？"], [true, true, true, true, true, false])
				}
			},
			{
				Type: "Vocal",
				OppositeAligned: false,
				Lead: {
					StartTime: 5,
					EndTime: 10,
					Syllables: MakeSyllables(["愛", "你", " ", "forever", " ", "一", "直"], [true, false, false, false, false, true, false])
				}
			}
		]
	})
	const m0 = zhSylMix.Type === "Syllable" && zhSylMix.Content[0].Type === "Vocal" ? zhSylMix.Content[0].Lead.Syllables : []
	const m1 = zhSylMix.Type === "Syllable" && zhSylMix.Content[1].Type === "Vocal" ? zhSylMix.Content[1].Lead.Syllables : []
	Check("ZH split punct: 你|，|好|不|好|？", RenderSyllables(m0), "nǐ，hǎo-bù-hǎo？")
	Check("ZH split EN mix: 愛|你| |forever| |一|直", RenderSyllables(m1), "ài-nǐ forever yī-zhí")
}

console.log(\`\\nTOTAL: \${passed} passed, \${failed} failed\`)
if (failed > 0) Deno.exit(1)
`

const tempDir = await Deno.makeTempDir({ prefix: "bl-romanize-test-" })
const entryPath = join(tempDir, "entry.ts")
const bundlePath = join(tempDir, "bundle.mjs")

try {
	await Deno.writeTextFile(entryPath, testSource)
	await esbuild.build({
		entryPoints: [entryPath],
		bundle: true,
		format: "esm",
		platform: "browser",
		outfile: bundlePath,
		plugins: [...denoPlugins({ configPath: join(extensionDir, "deno.json") })]
	})
	await esbuild.stop()

	const cmd = new Deno.Command(Deno.execPath(), {
		args: ["run", "--allow-net", "--allow-read", bundlePath],
		stdout: "inherit",
		stderr: "inherit"
	})
	const { code } = await cmd.output()
	if (code !== 0) {
		Deno.exit(code)
	}
} finally {
	await Deno.remove(tempDir, { recursive: true }).catch(() => {})
}
