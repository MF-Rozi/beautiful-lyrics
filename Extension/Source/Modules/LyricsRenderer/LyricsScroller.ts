// NPM
import "../../Simplebar/style.css"
// @deno-types="npm:@types/simplebar"
import SimpleBar from "npm:simplebar"

// Packages
import { Maid, Giveable } from "@Universal/Modules/Maid.ts"
import { Timeout, Defer } from "@Universal/Modules/Scheduler.ts"

// Imported Types
import { BaseVocals, SyncedVocals } from "./Types.d.ts"

// Types
type VocalGroup<V extends (BaseVocals | SyncedVocals)> = {
	GroupContainer: (HTMLDivElement | HTMLButtonElement),
	Vocals: V[] 
}
export type VocalGroups<V extends (BaseVocals | SyncedVocals)> = VocalGroup<V>[]

// Visual Constants
const DistanceToMaximumBlur = 4 // Any vocals beyond this unit of distance away will be at full-blur
const BlurScale = 1.25 // How much we scale the blur by

// Behavior Constants
const UserScrollingStopsAfter = 0.75 // Determines how long after the user stops scrolling that we allow auto-scrolling
const AutoScrollingStopsAfter = 0.15 // Grace period between smooth-scroll frames before marking auto-scroll complete
const AutoScrollingMaxDuration = 0.6 // Safety timeout if scrollend never fires for a programmatic scroll

// Class
export class LyricsScroller<V extends (BaseVocals | SyncedVocals)> implements Giveable {
	// Private Properties
	private readonly Maid: Maid

	private readonly ScrollContainer: HTMLDivElement
	private readonly LyricsContainer: HTMLDivElement
	private readonly VocalGroups: VocalGroups<V>

	private readonly LyricsAreSynced: boolean

	private readonly Scroller: SimpleBar
	private readonly ScrollerObject: HTMLElement
	private GroupDimensions: {
		Height: number;
		Center: number;
	}[] = []
	private AutoScrollBlocked: boolean = false
	private AutoScrolling: boolean = false
	private LastActiveVocalIndex: number = 0
	private LyricsEnded: boolean = false

	// Constructor
	public constructor(
		scrollContainer: HTMLDivElement, lyricsContainer: HTMLDivElement,
		vocalGroups: VocalGroups<V>, lyricsAreSynced: boolean
	) {
		// Mark our synced-state
		this.LyricsAreSynced = lyricsAreSynced

		// Create our maid
		this.Maid = new Maid()

		// Create our scroller
		this.Scroller = new SimpleBar(scrollContainer)
		this.ScrollerObject	= this.Scroller.getScrollElement()!
		this.Maid.Give(this.Scroller.unMount.bind(this.Scroller))

		// Store our arguments
		this.ScrollContainer = scrollContainer, this.LyricsContainer = lyricsContainer
		this.VocalGroups = vocalGroups

		// On scroll, block auto-scrolling
		this.WatchAutoScrollBlocking()

		// Watch for size changes on both viewport and lyrics content (e.g. fonts, interludes, resize)
		const resizeObserver = this.Maid.Give(
			new ResizeObserver(
				() => {
					this.UpdateLyricHeights()

					if (lyricsAreSynced) {
						this.MoveToActiveLyrics()
					}
				}
			)
		)
		resizeObserver.observe(this.ScrollContainer)
		resizeObserver.observe(this.LyricsContainer)

		// Immediately update our heights
		this.UpdateLyricHeights()

		// Synced lyrics have more complex interactions so we don't need to apply these to Static lyrics
		if (lyricsAreSynced) {
			// Handle our lyric active state changes since this affects scrolling/sizing
			this.HandleLyricActiveStateChanges()

			// Handle moving ourselves to the active lyrics
			this.MoveToActiveLyrics(true)
		}
	}

	// Private Methods
	private ToggleAutoScrollBlock(blocked: boolean) {
		if (this.AutoScrollBlocked !== blocked) {
			if (blocked) {
				this.AutoScrollBlocked = true
				this.ScrollContainer.classList.add("UserScrolling")
			} else {
				this.AutoScrollBlocked = false
				this.ScrollContainer.classList.remove("UserScrolling")
			}
		}
	}

	private MarkUserScrolling() {
		this.AutoScrolling = false
		this.Maid.Clean("WaitForAutoScroll")
		this.ToggleAutoScrollBlock(true)

		this.Maid.Give(
			Timeout(
				UserScrollingStopsAfter,
				() => this.MoveToActiveLyrics()
			),
			"WaitForUserToStopScrolling"
		)
	}

	private WatchAutoScrollBlocking() {
		const onScroll = () => {
			if ((this.AutoScrolling === false) || this.Scroller.isDragging) {
				this.MarkUserScrolling()
			} else {
				this.Maid.Give(
					Timeout(
						AutoScrollingStopsAfter,
						() => this.AutoScrolling = false
					),
					"WaitForAutoScroll"
				)
			}
		}

		const onScrollEnd = () => {
			if (this.AutoScrolling) {
				this.AutoScrolling = false
				this.Maid.Clean("WaitForAutoScroll")
			}
		}

		const onUserInput = () => {
			if (this.AutoScrolling || !this.AutoScrollBlocked) {
				this.MarkUserScrolling()
			} else {
				this.Maid.Give(
					Timeout(
						UserScrollingStopsAfter,
						() => this.MoveToActiveLyrics()
					),
					"WaitForUserToStopScrolling"
				)
			}
		}

		const onPointerDown = (event: PointerEvent) => {
			const target = event.target
			if ((target instanceof Element) && (target.closest(".simplebar-track") !== null)) {
				onUserInput()
			}
		}

		this.ScrollerObject.addEventListener("scroll", onScroll, { passive: true })
		this.ScrollerObject.addEventListener("scrollend", onScrollEnd, { passive: true })
		this.ScrollContainer.addEventListener("wheel", onUserInput, { passive: true })
		this.ScrollContainer.addEventListener("touchstart", onUserInput, { passive: true })
		this.ScrollContainer.addEventListener("pointerdown", onPointerDown, { passive: true })

		this.Maid.Give(() => {
			this.ScrollerObject.removeEventListener("scroll", onScroll)
			this.ScrollerObject.removeEventListener("scrollend", onScrollEnd)
			this.ScrollContainer.removeEventListener("wheel", onUserInput)
			this.ScrollContainer.removeEventListener("touchstart", onUserInput)
			this.ScrollContainer.removeEventListener("pointerdown", onPointerDown)
		})
	}

	private HandleLyricActiveStateChanges() {
		for(const vocalGroup of this.VocalGroups as VocalGroups<SyncedVocals>) {
			const hasInterlude = (vocalGroup.GroupContainer.querySelector(".Interlude") !== null)
			for(const vocal of vocalGroup.Vocals) {
				this.Maid.Give(
					vocal.ActivityChanged.Connect(() => {
						if (hasInterlude || (this.GroupDimensions.length !== this.VocalGroups.length)) {
							this.UpdateLyricHeights()
						}
						this.MoveToActiveLyrics(true)
					})
				)
			}
		}
	}

	private UpdateLyricHeights() {
		// Measure rendered positions directly relative to LyricsContainer (tracks interludes, wrapping, and font loads)
		const nextDimensions: { Height: number; Center: number }[] = []
		let changed = (this.GroupDimensions.length !== this.VocalGroups.length)
		for (let i = 0; i < this.VocalGroups.length; i++) {
			const element = this.VocalGroups[i].GroupContainer
			const halfHeight = (element.offsetHeight / 2)
			const center = (element.offsetTop + halfHeight)
			nextDimensions.push({ Height: halfHeight, Center: center })

			if (!changed) {
				const prev = this.GroupDimensions[i]
				if ((prev.Height !== halfHeight) || (prev.Center !== center)) {
					changed = true
				}
			}
		}

		this.GroupDimensions = nextDimensions
		if (changed) {
			this.Scroller.recalculate()
		}
	}

	private DetermineLyricBlur() {
		// Grab our start/end incides for our active vocals (we go by vocal not by group in this instance)
		let startIndex: (number | undefined), endIndex: (number | undefined)
		const vocals = []
		for (const vocalGroup of (this.VocalGroups as VocalGroups<SyncedVocals>)) {
			for(const vocal of vocalGroup.Vocals) {
				if (vocal.IsActive()) {
					const vocalIndex = vocals.length

					if (startIndex === undefined) {
						startIndex = vocalIndex
					}

					endIndex = vocalIndex
				}

				vocals.push(vocal)
			}
		}

		// If we don't have a start-index then set it to the end vocal
		if ((startIndex === undefined) || (endIndex === undefined)) {
			startIndex = this.LastActiveVocalIndex
			endIndex = startIndex
		} else {
			this.LastActiveVocalIndex = startIndex
		}

		// Now go through our vocals and apply the blur
		for (const [index, vocal] of vocals.entries()) {
			// Grab our distance
			const distance = Math.min(
				(
					(index < startIndex) ? (startIndex - index)
					: (index > endIndex) ? (index - endIndex)
					: 0
				),
				DistanceToMaximumBlur
			)

			// Update our blur now
			vocal.SetBlur(distance * BlurScale)
		}
	}

	private MoveToActiveLyrics(redetermineBlur?: true) {
		// We can't move to any active-lyrics if we aren't synced
		if (this.LyricsAreSynced === false) {
			return
		}

		// We need to redetermine our blur
		if (redetermineBlur) {
			this.DetermineLyricBlur()
		}

		// If we're still scrolling then don't do anything
		if (this.AutoScrollBlocked && this.Scroller.isScrolling) {
			return
		}

		// Ensure we have valid layout measurements
		const scrollViewportHeight = this.ScrollContainer.offsetHeight
		if (scrollViewportHeight <= 0) {
			return
		}
		if (this.GroupDimensions.length !== this.VocalGroups.length) {
			this.UpdateLyricHeights()
		}

		// Grab the margin that the lyrics-container adds at the top (this affects our scroll-position)
		const lyricsContainerStyle = globalThis.getComputedStyle(this.LyricsContainer)
		const lyricsContainerMarginTop = (parseFloat(lyricsContainerStyle.marginTop) || 0)
		
		// Check if we have an offset defined
		const offset = (
			(lyricsContainerStyle.getPropertyValue("--use-offset").trim() === "1")
			? (parseFloat(lyricsContainerStyle.lineHeight) || 0)
			: 0
		)

		// Determine our target visual center within the viewport
		const viewportCenter = ((scrollViewportHeight / 2) - offset)
		const minimumDistanceToAutoScroll = (viewportCenter - lyricsContainerMarginTop)
		const currentScrollTop = this.ScrollerObject.scrollTop
		const maximumScrollTop = Math.max(0, (this.ScrollerObject.scrollHeight - scrollViewportHeight))

		// Grab our active vocal-groups
		const activeVocalGroups = []
		for (const [index, vocalGroup] of (this.VocalGroups as VocalGroups<SyncedVocals>).entries()) {
			if (vocalGroup.Vocals.some(vocal => vocal.IsActive())) {
				activeVocalGroups.push(
					{
						Dimensions: this.GroupDimensions[index],
						Group: vocalGroup
					}
				)
			}
		}

		// If we have no active vocal-groups don't even bother
		if (activeVocalGroups.length === 0) {
			if ((this.AutoScrollBlocked === false) && this.LyricsEnded) {
				if (currentScrollTop < maximumScrollTop) {
					this.ScrollTo(maximumScrollTop)
				}
			}

			return
		}

		// Now determine our center
		let center = 0, totalHalfHeight = 0
		for(const activeVocalGroup of activeVocalGroups) {
			totalHalfHeight += activeVocalGroup.Dimensions.Height
			center += activeVocalGroup.Dimensions.Center
		}
		center /= activeVocalGroups.length

		const centerInScrollContent = (center + lyricsContainerMarginTop)

		// First determine if we're even past our minimum distance yet
		let scrollY: (number | undefined)
		if (
			this.AutoScrollBlocked
			|| (center > minimumDistanceToAutoScroll)
		) {
			// Now handle potentially unblocking auto-scrolling
			if (this.AutoScrollBlocked) {
				// Check if our center is on-screen
				if (
					(centerInScrollContent >= (currentScrollTop - totalHalfHeight))
					&& (centerInScrollContent <= (currentScrollTop + scrollViewportHeight + totalHalfHeight))
				) {
					this.ToggleAutoScrollBlock(false)
					this.DetermineLyricBlur()
				}
			}

			// Now if we are not blocked we can proceed
			if (this.AutoScrollBlocked === false) {
				// Align element center (center + marginTop) with viewportCenter without double-counting offset
				scrollY = (centerInScrollContent - viewportCenter)
			}
		} else if (currentScrollTop > 0) {
			scrollY = 0
		}

		// Now set our scroll position (hopefully)
		if (scrollY !== undefined) {
			this.ScrollTo(scrollY)
		}
	}

	private ScrollTo(yPosition: number) {
		const scrollViewportHeight = this.ScrollContainer.offsetHeight
		const maximumScrollTop = Math.max(0, (this.ScrollerObject.scrollHeight - scrollViewportHeight))
		const clampedY = Math.max(0, Math.min(maximumScrollTop, yPosition))

		if (Math.abs(this.ScrollerObject.scrollTop - clampedY) < 1) {
			return
		}

		this.AutoScrolling = true
		this.Maid.Give(
			Timeout(
				AutoScrollingMaxDuration,
				() => this.AutoScrolling = false
			),
			"WaitForAutoScroll"
		)
		this.ScrollerObject.scrollTop = clampedY
		this.Scroller.scrollY()
	}

	// Public Methods
	public SetLyricsEnded(ended: boolean) {
		this.LyricsEnded = ended
	}

	public ForceToActive(skippedByVocal?: true) {
		if (this.LyricsAreSynced === false) {
			return
		}

		this.Maid.Clean("WaitForUserToStopScrolling")
		this.ToggleAutoScrollBlock(false)
		this.UpdateLyricHeights()

		if (skippedByVocal) {
			this.Maid.Clean("ForceToActiveCSS")
		} else {
			this.ScrollContainer.classList.add("InstantScroll")
			this.Maid.Give(
				Defer(() => this.ScrollContainer.classList.remove("InstantScroll")),
				"ForceToActiveCSS"
			)
		}

		this.MoveToActiveLyrics(true)
	}

	public ForceToTop() {
		this.Maid.Clean("WaitForUserToStopScrolling")
		this.ToggleAutoScrollBlock(false)
		this.ScrollTo(0)
	}

	public Destroy() {
		this.Maid.Destroy()
	}
}