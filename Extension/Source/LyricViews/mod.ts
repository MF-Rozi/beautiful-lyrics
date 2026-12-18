// Styles
import "./style.scss"
import "../Stylings/Views.scss"

// Imported Types
import Spicetify from "@Spices/Spicetify/Types/App/Spicetify.ts"

// NPM Packages
import { checkKey } from "npm:@rwh/keystrokes"

// Web Modules
import { Maid } from "@Universal/Modules/Maid.ts"
import { Defer, Timeout } from "@Universal/Modules/Scheduler.ts"

// Spices
import {
	GlobalMaid,
	OnSpotifyReady,
	HistoryLocation, SpotifyHistory, SpotifyPlaybar
} from "@Spices/Spicetify/Services/Session.ts"
import {
	Song, SongChanged,
	SongLyrics, SongLyricsLoaded, HaveSongLyricsLoaded
} from "@Spices/Spicetify/Services/Player/mod.ts"

// Components
import CardView from "./Card/mod.ts"
import ContainedPageView from "./Page/Contained.ts"
import FullscreenPageView from "./Page/Fullscreen.ts"

// Our Modules
import { CreateElement, ApplyDynamicBackground } from "./Shared.ts"
import Icons from "./Icons.ts"

// Create our maid
const ViewMaid = GlobalMaid.Give(new Maid())

// Template Constants
const LoadingLyricsCard = `<div class="LoadingLyricsCard Loading"></div>`

// DOM Search Constants
const CurrentMainPage = ".Root__main-view .main-view-container div[data-overlayscrollbars-viewport]"
const LegacyMainPage = ".Root__main-view .main-view-container .os-host"
const RightSidebar = ".Root__right-sidebar"
const ContentsContainer = "aside#Desktop_PanelContainer_Id:has([data-npv-root]), aside, section.main-buddyFeed-container"
const SpotifyCardViewQuery = '[data-testid="lyrics-npv-section"], .main-nowPlayingView-section:not(:is(#BeautifulLyrics-CardView)):has(.main-nowPlayingView-lyricsTitle)'

const FindCardInsertAnchor = (container: HTMLElement): (HTMLDivElement | null) => {
	// 1. Legacy Spotify Now Playing View widget
	const legacyWidget = container.querySelector<HTMLDivElement>(".main-nowPlayingView-nowPlayingWidget")
	if (legacyWidget !== null) {
		return legacyWidget
	}

	// 2. Spotify 1.3.x Now Playing View ContextItemInfo (direct child of BelowVisualFrame, whose sibling is VisualFrame)
	const npvTitle = container.querySelector<HTMLElement>('[data-npv-root] [data-overlayscrollbars-viewport] .encore-text-title-small')
	if (npvTitle !== null) {
		let current: (HTMLElement | null) = npvTitle
		while ((current !== null) && (current.parentElement !== null)) {
			const parent = current.parentElement
			const prev = parent.previousElementSibling
			if (
				(prev !== null)
				&& (parent.nextElementSibling === null)
				&& (prev.querySelector("img, video, svg, [data-canvas-surface]") !== null)
			) {
				return current as HTMLDivElement
			}
			current = parent
		}
	}

	// 3. Sibling right before Spotify's DynamicSections wrapper containing lyrics-npv-section (skip our own inserted cards)
	const nativeLyricsSection = container.querySelector<HTMLElement>('[data-testid="lyrics-npv-section"]')
	const sectionsWrapper = nativeLyricsSection?.parentElement
	let prev = (sectionsWrapper?.previousElementSibling ?? null)
	while (
		(prev !== null)
		&& ((prev.id === "BeautifulLyrics-CardView") || prev.classList.contains("LoadingLyricsCard"))
	) {
		prev = prev.previousElementSibling
	}
	if (prev instanceof HTMLDivElement) {
		return prev
	}

	// 4. Canvas fallback
	return container.querySelector<HTMLDivElement>("canvas")
}

// Store our internal utilities
let SetPlaybarPageIconActiveState: (isActive: boolean) => void
let ActivePageView: (ContainedPageView | FullscreenPageView | undefined)

// Wait for Spotify to start our processing
OnSpotifyReady
.then( // Playbar Icons
	() => {
		// Store references for our buttons
		let lyricsButton: Spicetify.Playbar.Button
		let fullscreenButton: Spicetify.Playbar.Button

		// Lyrics Button
		{
			lyricsButton = new SpotifyPlaybar.Button(
				"Lyrics Page",
				Icons.LyricsPage,
				() => {
					if (ActivePageView === undefined) {
						SpotifyHistory.push(`/BeautifulLyrics/${checkKey("shift") ? "Fullscreen" : "Page"}`)
					} else {
						ActivePageView.Close()
						ActivePageView = undefined
					}
				},
				false, false
			)
			ViewMaid.Give(() => lyricsButton.deregister())

			SetPlaybarPageIconActiveState = (isActive: boolean) => lyricsButton.active = isActive
		}

		// Fullscreen Button
		{
			fullscreenButton = new SpotifyPlaybar.Button(
				"Enter Fullscreen",
				Icons.FullscreenOpen,
				() => SpotifyHistory.push(
					{
						pathname: "/BeautifulLyrics/Fullscreen",
						search: "",
						hash: "",
						state: {
							FromPlaybar: true
						}
					}
				),
				false,
				false
			)
			ViewMaid.Give(() => fullscreenButton.deregister())
	
			// Mark our fullscreen-button and force it to the right
			fullscreenButton.element.style.order = "100000"
			fullscreenButton.element.id = "BeautifulLyricsFullscreenButton"
		}

		// Handle removing our buttons if we DON'T have a song
		{
			const CheckForSongExistence = () => {
				if (Song === undefined) {
					lyricsButton.deregister()
					fullscreenButton.deregister()
				} else {
					lyricsButton.register()
					fullscreenButton.register()
				}
			}
			ViewMaid.Give(SongChanged.Connect(CheckForSongExistence))
			ViewMaid.Give(Timeout(1, CheckForSongExistence))
		}
	}
)
.then( // Right Side-bar/Card View
	() => {
		// Store our state
		let sidebar: HTMLDivElement
		let contentsContainer: (HTMLDivElement | undefined)
		let activeCardAnchor: (HTMLDivElement | null) = null
		const contentsContainerMaid = ViewMaid.Give(new Maid())
		const nowPlayingViewMaid = ViewMaid.Give(new Maid())

		// Each check method
		const CheckForNowPlaying = () => {
			// Check to see if we have our card anchor
			const cardAnchor = (
				(contentsContainer !== undefined)
				? FindCardInsertAnchor(contentsContainer)
				: null
			)

			// Clean-up when we are called
			nowPlayingViewMaid.CleanUp()
			activeCardAnchor = cardAnchor

			if (cardAnchor === null) {
				return
			}

			// Immediately add our class to the top container
			const backgroundMaid = nowPlayingViewMaid.Give(new Maid())
			let backgroundApplied = false
			const CheckDynamicBackground = () => {
				if (SpotifyHistory.location.pathname === "/BeautifulLyrics/Fullscreen") {
					backgroundMaid.CleanUp()
					backgroundApplied = false
				} else if (backgroundApplied === false) {
					backgroundApplied = true
					ApplyDynamicBackground(contentsContainer!, backgroundMaid)
				}
			}
			CheckDynamicBackground()
			nowPlayingViewMaid.Give(SpotifyHistory.listen(CheckDynamicBackground))

			// Now we can monitor for Spotifys lyrics card (and hide it)
			const cardContainer = cardAnchor.parentElement!
			const CheckForLyricsCard = () => {
				for (const cardView of cardContainer.querySelectorAll<HTMLElement>(SpotifyCardViewQuery)) {
					cardView.style.display = "none"
				}
			}
			CheckForLyricsCard()
			const containerObserver = nowPlayingViewMaid.Give(new MutationObserver(CheckForLyricsCard))
			containerObserver.observe(cardContainer, { childList: true, subtree: true })

			// Also handle our own card
			const ShouldCreateCard = () => {
				if (
					// We shouldn't be rendering the card-view when we have another of our views open
					SpotifyHistory.location.pathname.startsWith("/BeautifulLyrics")
					|| (Song === undefined)
					|| (HaveSongLyricsLoaded && (SongLyrics === undefined))
				) {
					nowPlayingViewMaid.Clean("Card")
					return
				} else if (HaveSongLyricsLoaded === false) { // Render a template if we're still loading our lyrics
					const card = nowPlayingViewMaid.Give(CreateElement<HTMLDivElement>(LoadingLyricsCard), "Card")
					cardAnchor.after(card)

					return
				}

				nowPlayingViewMaid.Give(new CardView(cardAnchor), "Card")
			}
			ShouldCreateCard()
			nowPlayingViewMaid.GiveItems(
				SongLyricsLoaded.Connect(ShouldCreateCard),
				SpotifyHistory.listen(ShouldCreateCard)
			)
		}
		const DeferCheckForNowPlaying = () => ViewMaid.Give(Defer(CheckForNowPlaying), "CheckForNowPlaying")

		const CheckForContentsContainer = () => {
			const nextContentsContainer = (sidebar.querySelector<HTMLDivElement>(ContentsContainer) ?? undefined)
			const nextCardAnchor = (
				(nextContentsContainer !== undefined)
				? FindCardInsertAnchor(nextContentsContainer)
				: null
			)

			// Avoid tearing down an already-mounted card/background if container and anchor haven't changed
			if (
				(nextContentsContainer === contentsContainer)
				&& (nextCardAnchor === activeCardAnchor)
				&& ((activeCardAnchor === null) || activeCardAnchor.isConnected)
			) {
				return
			}

			// Clean-up when container or anchor actually changed
			contentsContainerMaid.CleanUp()
			nowPlayingViewMaid.CleanUp()
			activeCardAnchor = null

			// Determine if our contents-container even exists
			contentsContainer = nextContentsContainer
			if (contentsContainer === undefined) {
				return
			}

			// Check if there's anything we can do immediately
			CheckForNowPlaying()

			// Handle when we should check
			contentsContainerMaid.Give(SongChanged.Connect(DeferCheckForNowPlaying))
		}
		const DeferCheckForContentsContainer = () => ViewMaid.Give(Defer(CheckForContentsContainer), "CheckForContentsContainer")

		const CheckForSidebar = () => {
			// Check for our sidebar existing
			const newSidebar = document.querySelector<HTMLDivElement>(RightSidebar)
			if (newSidebar === null) {
				ViewMaid.Give(Defer(CheckForSidebar), "CheckForSidebar")
				return
			}
			sidebar = newSidebar

			// Create our observer (ignore mutations inside our own card/background so Show lyrics never triggers teardown)
			const IsOwnExtensionNode = (node: Node): boolean => {
				if (node instanceof Element) {
					return (
						(node.id === "BeautifulLyrics-CardView")
						|| node.classList.contains("LoadingLyricsCard")
						|| node.classList.contains("BeautifulLyricsBackground-Container")
						|| (node.closest("#BeautifulLyrics-CardView, .LoadingLyricsCard") !== null)
					)
				}
				return (node.parentElement?.closest("#BeautifulLyrics-CardView, .LoadingLyricsCard") !== null)
			}
			const sidebarChildObserver = ViewMaid.Give(
				new MutationObserver((mutations) => {
					const hasExternalMutation = mutations.some((mutation) => {
						if (IsOwnExtensionNode(mutation.target)) {
							return false
						}
						const allNodesAreOurs = (
							Array.from(mutation.addedNodes).every(IsOwnExtensionNode)
							&& Array.from(mutation.removedNodes).every(IsOwnExtensionNode)
						)
						return !allNodesAreOurs
					})
					if (hasExternalMutation) {
						DeferCheckForContentsContainer()
					}
				})
			)

			// Check if there's anything we can do immediately
			CheckForContentsContainer()

			// Observe our sidebar subtree
			sidebarChildObserver.observe(sidebar, { childList: true, subtree: true })
		}
		CheckForSidebar()
	}
)
.then( // Location Handler
	() => {
		let pageContainer: HTMLDivElement
		let pageContainerIsLegacy = false

		const HandleSpotifyLocation = (location: HistoryLocation) => {
			// Remove our previous page-view
			ViewMaid.Clean("PageView")
	
			// Now handle our page-view
			if (location.pathname === "/BeautifulLyrics/Page") {
				SetPlaybarPageIconActiveState(true)
				ActivePageView = ViewMaid.Give(new ContainedPageView(pageContainer, pageContainerIsLegacy), "PageView")
				ActivePageView.Closed.Connect(() => SetPlaybarPageIconActiveState(false))
				ActivePageView.Closed.Connect(() => ActivePageView = undefined)
			} else if (location.pathname === "/BeautifulLyrics/Fullscreen") {
				ActivePageView = ViewMaid.Give(new FullscreenPageView(location.state?.FromPlaybar), "PageView")
				ActivePageView.Closed.Connect(() => ActivePageView = undefined)
			}
		}

		// Wait until we find our MainPageContainer
		const SearchDOM = () => {
			// Go through each container possibility
			let possibleContainer = document.querySelector<HTMLDivElement>(CurrentMainPage) ?? undefined
			let possiblyLegacy = false
			if (possibleContainer === undefined) {
				possibleContainer = document.querySelector<HTMLDivElement>(LegacyMainPage) ?? undefined
				possiblyLegacy = true
			}

			// If we still have no container we need to wait again for it
			if (possibleContainer === undefined) {
				ViewMaid.Give(Defer(SearchDOM))
			} else {
				pageContainer = possibleContainer
				pageContainerIsLegacy = possiblyLegacy
				HandleSpotifyLocation(SpotifyHistory.location)
				ViewMaid.Give(SpotifyHistory.listen(HandleSpotifyLocation))
			}
		}
		SearchDOM()
	}
)
.then( // Spotify Fullscreen Button Removal
	() => {
		const HideNativeFullscreenButtons = (controlsContainer: Element) => {
			for (const element of controlsContainer.children) {
				if (
					(element.attributes.getNamedItem("data-testid")?.value === "fullscreen-mode-button")
					&& (element.id !== "BeautifulLyricsFullscreenButton")
				) {
					(element as HTMLElement).style.display = "none"
				}
			}
		}

		const SearchDOM = () => {
			const controlsContainer = document.querySelector<HTMLButtonElement>(".main-nowPlayingBar-extraControls")
			if (controlsContainer === null) {
				ViewMaid.Give(Defer(SearchDOM))
			} else {
				HideNativeFullscreenButtons(controlsContainer)
				const observer = ViewMaid.Give(new MutationObserver(() => HideNativeFullscreenButtons(controlsContainer)))
				observer.observe(controlsContainer, { childList: true })
			}
		}
		SearchDOM()
	}
)