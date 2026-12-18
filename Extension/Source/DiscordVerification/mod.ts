// Spices
import {
	GlobalMaid,
	OnSpotifyReady,
	HistoryLocation, SpotifyHistory,
	ShowNotification, SpotifyFetch
} from "@Spices/Spicetify/Services/Session.ts"
import { Timeout } from "@Universal/Modules/Scheduler.ts"

// Module
OnSpotifyReady
.then(
	() => {
		const CheckForVerifySignal = async (location: HistoryLocation) => {
			const rawDiscordId = location.search.match(/&DiscordId=(\d+)/)?.[1]
			if (rawDiscordId === undefined) {
				return
			}

			const goBackTo = SpotifyHistory.entries[SpotifyHistory.entries.length - 2]
			GlobalMaid.Give(
				Timeout(
					0.05,
					() => SpotifyHistory.push(goBackTo)
				)
			)

			let discordId: bigint
			try {
				discordId = BigInt(rawDiscordId)
			} catch (_) {
				ShowNotification(
					`Cannot Verify Your Discord Account (Invalid Discord Id, ${rawDiscordId})`,
					"error",
					5
				)
				return
			}

			ShowNotification(
				`Discord verification service is no longer hosted.`,
				"warning",
				6
			)
			return
		}
		CheckForVerifySignal(SpotifyHistory.location)
		GlobalMaid.Give(SpotifyHistory.listen(CheckForVerifySignal))
	}
)