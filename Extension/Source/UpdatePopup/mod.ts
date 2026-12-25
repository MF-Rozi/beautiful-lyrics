// Styles
import "./style.scss"

// Spices
import { GlobalMaid } from "@Spices/Spicetify/Services/Session.ts"
import { GetInstantStore } from "@Spices/Spicetify/Services/Cache.ts"

// Web-Modules
import { Maid } from "@Universal/Modules/Maid.ts"

// Shared Modules
import { CreateElement } from "../LyricViews/Shared.ts"

// Components
import Button from "../Components/Button.ts"

// Element Sources
const PopupElement = `
<div id="BeautifulLyrics_UpdatePopup">
	<span class="UpdateTitle">NEW Update!</span>
	<span class="ExtensionTitle">Beautiful Lyrics</span>
	<div class="BackgroundRenderingImprovements">
		<span class="Title">Improved Performance!</span>
		<span class="SubTitle">Drastically less GPU/CPU Usage and Bug Fixes!</span>
		<div class="VideoGradient"></div>
	</div>
	<div class="PopupButtons">
		<button class="CloseButton">
			<span>Close</span>
		</button>
	</div>
</div>
`

// Constructor
export default function() {
	const seenUpdatesStore = GetInstantStore<Record<string, true>>(
		"BeautifulLyrics/SeenUpdates", 1,
		{}
	)
	if (seenUpdatesStore.Items.BackgroundRenderingImprovements === true) {
		return
	}
	seenUpdatesStore.Items.BackgroundRenderingImprovements = true
	seenUpdatesStore.SaveChanges()

	const popupMaid = GlobalMaid.Give(new Maid(), "UpdatePopup")
	const popupElement = popupMaid.Give(CreateElement(PopupElement))

	// Popup Buttons
	{
		const closeButtonLabel = popupElement.querySelector<HTMLButtonElement>(".CloseButton")!

		const closeButton = popupMaid.Give(new Button(closeButtonLabel))
		closeButton.Clicked.Connect(
			() => {
				GlobalMaid.Clean("UpdatePopup")
			}
		)
	}

	document.body.appendChild(popupElement)
}