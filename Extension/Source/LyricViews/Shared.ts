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

		const sourceSize = Math.min(image.width, image.height) // Crop to a square
		if (sourceSize <= 0) {
			return
		}
		// Downscale cover art before applying heavy canvas blur (saves huge CPU/GPU work for ambient background)
		const originalSize = Math.min(sourceSize, 160)
		const blurRadius = Math.max(8, Math.round(originalSize * 0.12))
		const blurExtent = Math.ceil(3 * blurRadius) // Blur spread extent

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
			((image.width - sourceSize) / 2), ((image.height - sourceSize) / 2),
			sourceSize, sourceSize,
			0, 0,
			originalSize, originalSize
		)

		// Expand canvas to accommodate blur effect
		const padding = (blurExtent * 1.5)
		const expandedSize = originalSize + padding
		const blurredCanvas = new OffscreenCanvas(expandedSize, expandedSize)
		const blurredCtx = blurredCanvas.getContext('2d')!

		blurredCtx.filter = `hue-rotate(${placeholderHueShift ?? 0}deg) blur(${blurRadius}px)`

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

	const renderer = new THREE.WebGLRenderer({ alpha: true, antialias: false, powerPreference: "low-power" })
	const rendererElement = renderer.domElement
	renderer.setPixelRatio(1)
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
		nextTexture.minFilter = THREE.LinearFilter
		nextTexture.magFilter = THREE.LinearFilter
		nextTexture.generateMipmaps = false
		nextTexture.needsUpdate = true

		const previousTexture = currentTexture
		currentTexture = nextTexture
		materialUniforms.BlurredCoverArt.value = nextTexture
		if (previousTexture !== undefined) {
			previousTexture.dispose()
		}
		if (!document.hidden && (renderWidth > 0) && (renderHeight > 0)) {
			renderer.render(renderScene, RenderCamera)
		}
	}

	let renderWidth = 0
	let renderHeight = 0
	{
		const BackgroundRenderScale = 0.25
		const MaxRenderDimension = 320
		const UpdateDimensions = () => {
			const width = element.clientWidth
			const height = element.clientHeight
			if ((width <= 0) || (height <= 0)) {
				renderWidth = 0
				renderHeight = 0
				return
			}

			const maxSide = Math.max(width, height)
			const scale = Math.min(BackgroundRenderScale, (MaxRenderDimension / maxSide))
			const nextWidth = Math.max(32, Math.round(width * scale))
			const nextHeight = Math.max(32, Math.round(height * scale))
			if ((nextWidth === renderWidth) && (nextHeight === renderHeight)) {
				return
			}
			renderWidth = nextWidth
			renderHeight = nextHeight

			// Keep CSS width/height at 100% while shading a compact blurred buffer (~16x-40x less GPU fillrate)
			renderer.setSize(renderWidth, renderHeight, false)
	
			const largestAxis = ((renderWidth > renderHeight) ? "X" : "Y")
			const largestAxisSize = ((renderWidth > renderHeight) ? renderWidth : renderHeight)

			materialUniforms.BackgroundCircleOrigin.value.set((renderWidth / 2), (renderHeight / 2))
			materialUniforms.BackgroundCircleRadius.value = (largestAxisSize * 1.5)

			materialUniforms.CenterCircleOrigin.value.set((renderWidth / 2), (renderHeight / 2))
			materialUniforms.CenterCircleRadius.value = (
				largestAxisSize
				* ((largestAxis === "X") ? 1 : 0.75)
			)
	
			materialUniforms.LeftCircleOrigin.value.set(0, renderHeight)
			materialUniforms.LeftCircleRadius.value = (largestAxisSize * 0.75)
			
			materialUniforms.RightCircleOrigin.value.set(renderWidth, 0)
			materialUniforms.RightCircleRadius.value = (
				largestAxisSize
				* ((largestAxis === "X") ? 0.65 : 0.5)
			)

			if (!document.hidden) {
				renderer.render(renderScene, RenderCamera)
			}
		}
		UpdateDimensions()
		maid.Give(OnPreRender(UpdateDimensions), "InitialDimensions")
		const sizeObserver = maid.Give(new ResizeObserver(UpdateDimensions))
		sizeObserver.observe(element)
	}

	UpdateBackgroundImages()
	maid.Give(CoverArtBlurred.Connect(UpdateBackgroundImages))

	// Render ambient background at ~24 FPS and pause completely when window/tab is hidden; keyed in Maid to prevent leak
	const TargetFrameIntervalMs = (1000 / 24)
	let lastRenderAt = 0
	const RenderUpdate = () => {
		if (document.hidden) {
			return
		}
		const now = performance.now()
		if (
			(renderWidth > 0)
			&& (renderHeight > 0)
			&& ((now - lastRenderAt) >= TargetFrameIntervalMs)
		) {
			lastRenderAt = now
			materialUniforms.Time.value = (now / 3500)
			renderer.render(renderScene, RenderCamera)
		}
		maid.Give(OnPreRender(RenderUpdate), "RenderLoop")
	}
	const OnVisibilityChange = () => {
		if (document.hidden) {
			maid.Clean("RenderLoop")
		} else {
			lastRenderAt = 0
			maid.Give(OnPreRender(RenderUpdate), "RenderLoop")
		}
	}
	document.addEventListener("visibilitychange", OnVisibilityChange)
	maid.Give(() => document.removeEventListener("visibilitychange", OnVisibilityChange))
	RenderUpdate()

	element.prepend(renderer.domElement)
}