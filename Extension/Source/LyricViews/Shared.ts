// Imported Types
import type { RomanizedLanguage } from "@Spices/Spicetify/Services/Player/mod.ts"

// NPM Packages
import seedrandom from "npm:seedrandom"

// JSR
import * as THREE from "jsr:@3d/three"

// Web-Modules
import { Signal } from "@Universal/Modules/Signal.ts"
import type { Maid } from "@Universal/Modules/Maid.ts"
import { OnPreRender } from "@Universal/Modules/Scheduler.ts"

// Spices
import { GetInstantStore } from "@Spices/Spicetify/Services/Cache.ts"
import {
	Song, SongChanged,
	SongContext, SongContextChanged
} from "@Spices/Spicetify/Services/Player/mod.ts"

// Shaders
import {
	GetShaderUniforms, type ShaderUniforms,
	VertexShader, FragmentShader
} from "./Shaders.ts"

// Our store
export const Store = GetInstantStore<
	{
		CardLyricsVisible: boolean;
		PlaybarDetailsHidden: boolean;
		RomanizedLanguages: {[key in RomanizedLanguage]: boolean};
	}
>(
	"BeautifulLyrics/LyricViews", 1,
	{
		CardLyricsVisible: false,
		PlaybarDetailsHidden: false,
		RomanizedLanguages: {
			Chinese: false,
			Japanese: false,
			Korean: false,
		}
	}
)

// Shared Signals
const LanguageRomanizationChangedSignal = new Signal<(language: string, isRomanized: boolean) => void>()
export const LanguageRomanizationChanged = LanguageRomanizationChangedSignal.GetEvent()

// Shared Methods
export const CreateElement = <E = HTMLElement>(text: string) => {
	const element = document.createElement("div")
	element.innerHTML = text
	return element.firstElementChild as E
}

export const ToggleLanguageRomanization = (language: RomanizedLanguage, isRomanized: boolean) => {
	// Determine whether or not we've even changed in state
	if (Store.Items.RomanizedLanguages[language] !== isRomanized) {
		// Update ourselves
		Store.Items.RomanizedLanguages[language] = isRomanized

		// Save our changes
		Store.SaveChanges()

		// Now fire that we've changed
		LanguageRomanizationChangedSignal.Fire(language, isRomanized)
	}
}

export const IsLanguageRomanized = (language: RomanizedLanguage): boolean => {
	return (Store.Items.RomanizedLanguages[language] === true)
}

// Handle applying our dynamic-background
const BackgroundClassName = "BeautifulLyricsBackground"

const PlaceholderCoverArtSvg = `
<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#fff04d"/>
      <stop offset="45%" stop-color="#ff6e30"/>
      <stop offset="100%" stop-color="#d61c4e"/>
    </linearGradient>
  </defs>
  <rect width="512" height="512" fill="url(#bg)"/>
  <path fill="#fff" d="M202 184v117.5a42 42 0 1 0 24 38V218h104v83.5a42 42 0 1 0 24 38V184H202zm-18 175.5a18 18 0 1 1 0-36 18 18 0 0 1 0 36zm128 0a18 18 0 1 1 0-36 18 18 0 0 1 0 36z"/>
</svg>
`.trim()
const PlaceholderCoverArtDataUri = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(PlaceholderCoverArtSvg)}`

export const GetCoverArtForSong = (): [string, (number | undefined)] => {
	// DJ is ALWAYS guaranteed to have a cover-art
	if (Song?.Type === "DJ") {
		return [Song.CoverArt.Big, undefined]
	}

	const coverArt = (
		(Song?.Type === "Local")
		? (
			Song?.CoverArt
			?? (
				(SongContext?.CoverArt !== undefined)
				? `spotify:image:${SongContext.CoverArt}`
				: undefined
			)
		)
		: Song?.CoverArt.Big
	)
	if (coverArt === undefined) {
		return [
			PlaceholderCoverArtDataUri,
			(75 + ((360 - 75) * seedrandom(Song?.Uri)()))
		]
	} else {
		return [coverArt, undefined]
	}
}

// Blurred Cover Art Generation
let Blurred_CovertArt: (OffscreenCanvas | undefined)
let FallbackCoverArtCanvas: (OffscreenCanvas | undefined)
const GetFallbackCoverArtCanvas = (): OffscreenCanvas => {
	if (FallbackCoverArtCanvas === undefined) {
		const canvas = new OffscreenCanvas(1, 1)
		const ctx = canvas.getContext('2d')
		if (ctx !== null) {
			ctx.clearRect(0, 0, 1, 1)
		}
		FallbackCoverArtCanvas = canvas
	}
	return FallbackCoverArtCanvas
}
const CoverArtBlurred = new Signal()
const GenerateBlurredCoverArt = async () => {
	try {
		const [coverArt, placeholderHueShift] = GetCoverArtForSong()

		const image = new Image()
		image.src = coverArt
		await image.decode()

		const originalSize = Math.min(image.width, image.height) // Crop to a square
		if (originalSize <= 0) {
			return
		}
		const blurExtent = Math.ceil(3 * 40) // Blur spread extent

		// Create a square canvas to crop the image into a circle
		const circleCanvas = new OffscreenCanvas(originalSize, originalSize)
		const circleCtx = circleCanvas.getContext('2d')!

		// Create circular clipping mask
		circleCtx.beginPath()
		circleCtx.arc(originalSize / 2, originalSize / 2, originalSize / 2, 0, Math.PI * 2)
		circleCtx.closePath()
		circleCtx.clip()

		// Draw the original image inside the circular clip
		circleCtx.drawImage(
			image,
			((image.width - originalSize) / 2), ((image.height - originalSize) / 2),
			originalSize, originalSize,
			0, 0,
			originalSize, originalSize
		)

		// Expand canvas to accommodate blur effect
		const padding = (blurExtent * 1.5)
		const expandedSize = originalSize + padding
		const blurredCanvas = new OffscreenCanvas(expandedSize, expandedSize)
		const blurredCtx = blurredCanvas.getContext('2d')!

		blurredCtx.filter = `hue-rotate(${placeholderHueShift ?? 0}deg) blur(${40}px)`

		// Draw the cropped circular image in the center of the expanded canvas
		blurredCtx.drawImage(circleCanvas, (padding / 2), (padding / 2))

		if (GetCoverArtForSong()[0] === coverArt) {
			Blurred_CovertArt = blurredCanvas
			CoverArtBlurred.Fire()
		}
	} catch (error) {
		console.warn("[BeautifulLyrics] Failed to generate blurred cover art:", error)
	}
}
GenerateBlurredCoverArt()
SongChanged.Connect(GenerateBlurredCoverArt)
SongContextChanged.Connect(GenerateBlurredCoverArt) // We might use Playlist cover instead

// Setup Referential Renderer Objects
const RenderCamera = new THREE.OrthographicCamera(
	-1, 1, 1, -1, 0.1, 10
) as ( THREE.OrthographicCamera & { position: THREE.Vector3 } )
RenderCamera.position.z = 1
const MeshGeometry = new THREE.PlaneGeometry(2, 2)

export const ApplyDynamicBackground = (element: HTMLElement, maid: Maid) => {
	// Give our element the class
	{
		element.classList.toggle(BackgroundClassName, true)
		maid.Give(() => element.classList.toggle(BackgroundClassName, false))

		// Handle re-adding our class IF we are removed
		const observer = maid.Give(new MutationObserver(() => element.classList.toggle(BackgroundClassName, true)))
		observer.observe(
			element,
			{ attributes: true, attributeFilter: ['class'], childList: false, subtree: false }
		)
	}

	const renderScene = new THREE.Scene()
	const materialUniforms = GetShaderUniforms()
	const meshMaterial = new THREE.ShaderMaterial(
		{
			uniforms: materialUniforms,
			vertexShader: VertexShader,
			fragmentShader: FragmentShader,
		}
	) as (THREE.MeshBasicMaterial & THREE.ShaderMaterial & { uniforms: ShaderUniforms })
	const sceneMesh = new THREE.Mesh(MeshGeometry, meshMaterial)
	renderScene.add(sceneMesh)

	let currentTexture: (THREE.CanvasTexture | undefined)
	const DisposeCurrentTexture = () => {
		if (currentTexture !== undefined) {
			currentTexture.dispose()
			currentTexture = undefined
		}
	}

	const renderer = new THREE.WebGLRenderer({ alpha: true })
	const rendererElement = renderer.domElement
	renderer.setPixelRatio(globalThis.devicePixelRatio)
	rendererElement.classList.add(`${BackgroundClassName}-Container`)
	maid.Give(
		() => {
			DisposeCurrentTexture()
			meshMaterial.dispose()
			renderer.dispose()
			renderer.forceContextLoss()
		}
	)
	maid.Give(rendererElement)

	const UpdateBackgroundImages = () => {
		const sourceCanvas = Blurred_CovertArt ?? GetFallbackCoverArtCanvas()
		const nextTexture = new THREE.CanvasTexture(sourceCanvas)
		nextTexture.minFilter = THREE.NearestFilter
		nextTexture.magFilter = THREE.NearestFilter
		nextTexture.needsUpdate = true

		const previousTexture = currentTexture
		currentTexture = nextTexture
		materialUniforms.BlurredCoverArt.value = nextTexture
		if (previousTexture !== undefined) {
			previousTexture.dispose()
		}
		renderer.render(renderScene, RenderCamera)
	}
	UpdateBackgroundImages()
	maid.Give(CoverArtBlurred.Connect(UpdateBackgroundImages))

	{
		const UpdateDimensions = () => {
			const width = element.clientWidth
			const height = element.clientHeight
			renderer.setSize(width, height)
	
			const scaledWidth = (width * globalThis.devicePixelRatio)
			const scaledHeight = (height * globalThis.devicePixelRatio)
	
			const largestAxis = ((scaledWidth > scaledHeight) ? "X" : "Y")
			const largestAxisSize = ((scaledWidth > scaledHeight) ? scaledWidth : scaledHeight)

			materialUniforms.BackgroundCircleOrigin.value.set((scaledWidth / 2), (scaledHeight / 2))
			materialUniforms.BackgroundCircleRadius.value = (largestAxisSize * 1.5)

			materialUniforms.CenterCircleOrigin.value.set((scaledWidth / 2), (scaledHeight / 2))
			materialUniforms.CenterCircleRadius.value = (
				largestAxisSize
				* ((largestAxis === "X") ? 1 : 0.75)
			)
	
			materialUniforms.LeftCircleOrigin.value.set(0, scaledHeight)
			materialUniforms.LeftCircleRadius.value = (largestAxisSize * 0.75)
			
			materialUniforms.RightCircleOrigin.value.set(scaledWidth, 0)
			materialUniforms.RightCircleRadius.value = (
				largestAxisSize
				* ((largestAxis === "X") ? 0.65 : 0.5)
			)
		}
		maid.Give(OnPreRender(UpdateDimensions))
		const sizeObserver = maid.Give(new ResizeObserver(UpdateDimensions))
		sizeObserver.observe(element)
	}

	const RenderUpdate = () => {
		materialUniforms.Time.value = (performance.now() / 3500)
		renderer.render(renderScene, RenderCamera)
		maid.Give(OnPreRender(RenderUpdate))
	}
	RenderUpdate()

	element.prepend(renderer.domElement)
}