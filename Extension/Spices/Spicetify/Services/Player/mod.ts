// Spotify Types
import type { TrackInformationResponse, TrackInformation, TrackReleaseDate } from "../../Types/API/InternalTrackInformation.ts"
import type TrackMetadata from "../../Types/App/TrackMetadata.ts"

// Web-Modules
import { Signal, type Event } from "@Universal/Modules/Signal.ts"
import { Maid } from "@Universal/Modules/Maid.ts"
import { Defer, OnPreRender, Timeout } from "@Universal/Modules/Scheduler.ts"

// Spicetify Services
import {
	GlobalMaid,
	OnSpotifyReady,
	SpotifyPlayer, SpotifyPlatform, SpotifyURI, SpotifyRequestBuilder
} from "../Session.ts"
import { GetExpireStore } from '../Cache.ts'

// Our Modules
import {
	ROMANIZER_VERSION,
	TransformProviderLyrics,
	type ProviderLyrics, type TransformedLyrics, type RomanizedLanguage
} from "./LyricUtilities.ts"
import { FetchLyricsForTrack, type TrackQueryMetadata } from "./LyricsProviders.ts"

// Re-export some useful types
export type { RomanizedLanguage, TransformedLyrics }

// Create our maid for the Player
const PlayerMaid = GlobalMaid.Give(new Maid())

// Create our signals/expose events
type TimeStepped = (deltaTime: number, skipped?: true) => void
const [
	SongChangedSignal, SongContextChangedSignal,
	SongDetailsLoadedSignal, SongLyricsLoadedSignal,
	IsPlayingChangedSignal, TimeSteppedSignal,
	IsShufflingChangedSignal, LoopModeChangedSignal,
	IsLikedChangedSignal
] = PlayerMaid.GiveItems(
	new Signal(), new Signal(),
	new Signal(), new Signal(),
	new Signal(), new Signal<TimeStepped>(),
	new Signal(), new Signal(),
	new Signal()
)
export const SongChanged: Event = SongChangedSignal.GetEvent()
export const SongContextChanged: Event = SongContextChangedSignal.GetEvent()
export const SongDetailsLoaded: Event = SongDetailsLoadedSignal.GetEvent()
export const SongLyricsLoaded: Event = SongLyricsLoadedSignal.GetEvent()
export const IsPlayingChanged: Event = IsPlayingChangedSignal.GetEvent()
export const TimeStepped: Event<TimeStepped> = TimeSteppedSignal.GetEvent()
export const IsShufflingChanged: Event = IsShufflingChangedSignal.GetEvent()
export const LoopModeChanged: Event = LoopModeChangedSignal.GetEvent()
export const IsLikedChanged: Event = IsLikedChangedSignal.GetEvent()

// Store our song state
export type DJMetadata = {
	Type: "DJ";

	Uri: string;
	Action: string;
	CoverArt: {
		Large: string;
		Big: string;
		Default: string;
		Small: string;
	};
}
export type LocalSongMetadata = {
	Type: "Local";

	Uri: string;
	Duration: number;
	CoverArt?: string;
}
export type StreamedSongMetadata = {
	Type: "Streamed";

	Uri: string;
	Id: string;
	InternalId: string;
	Duration: number;
	CoverArt: {
		Large: string;
		Big: string;
		Default: string;
		Small: string;
	};
}
export type SongMetadata = (StreamedSongMetadata | LocalSongMetadata | DJMetadata)
export let Song: (SongMetadata | undefined) = undefined

export type SongContextDetails = (
	{
		Uri: string;
		Description: string;
		CoverArt?: string;
	}
	& (
		{
			Type: "Album",
			Id: string
		}
		| {
			Type: "Playlist",
			Id: string
		}
		| {
			Type: "LocalFiles"
		}
		| {
			Type: "Other"
		}
	)
)
export let SongContext: (SongContextDetails | undefined) = undefined

export let IsLiked = false
export let HasIsLikedLoaded = false

// Static Song Helpers
export const SetIsLiked = (isLiked: boolean): (false | void) => ((isLiked !== IsLiked) && SpotifyPlayer.setHeart(isLiked))
export const GetDurationString = (): string => {
	if (Song?.Type === "DJ") {
		throw new Error("Cannot get duration of a DJ track")
	}

	const duration = (Song?.Duration ?? 0)
	const minutes = Math.floor(duration / 60)
	const seconds = Math.floor(duration % 60)
	return `${(duration >= 600) ? minutes.toString().padStart(2, "0") : minutes}:${seconds.toString().padStart(2, "0")}`
}

// Store our Playback state
export let Timestamp: number = -1
export let IsPlaying: boolean = false
export let IsShuffling: boolean = false
type LoopModeOption = ("Off" | "Song" | "Context")
export let LoopMode: LoopModeOption = "Off"

// Static Playback Helpers
export const SetLoopMode = (loopMode: LoopModeOption): void => (
	SpotifyPlayer.setRepeat(
		(loopMode === "Off") ? 0
		: (loopMode === "Context") ? 1 : 2
	)
)
export const SetIsShuffling = (isShuffling: boolean): void => SpotifyPlayer.setShuffle(isShuffling)
export const SetIsPlaying = (isPlaying: boolean): (false | void) => (
	(isPlaying !== IsPlaying)
	&& (isPlaying ? SpotifyPlayer.play() : SpotifyPlayer.pause())
)
let pendingSeekExpiresAt: number = 0
export const SeekTo = (timestamp: number): void => {
	pendingSeekExpiresAt = (performance.now() + 750)
	SpotifyPlayer.seek(timestamp * 1000)
}
export const GetTimestampString = (): string => {
	if (Song?.Type === "DJ") {
		throw new Error("Cannot get Timestamp of a DJ track")
	}

	const duration = (Song?.Duration ?? 0)
	const minutes = Math.floor(Timestamp / 60)
	const seconds = Math.floor(Timestamp % 60)
	return `${(duration >= 600) ? minutes.toString().padStart(2, "0") : minutes}:${seconds.toString().padStart(2, "0")}`
}

// Handle our Details
export type LocalSongDetails = {
	IsLocal: true;

	Name: string;
	Album: string;
	Artists?: string[];
}
type StreamedArtistsDetails = {
	InternalId: string;
	Id: string;
	Name: string;
}
export type StreamedSongDetails = {
	IsLocal: false;

	ISRC: string;
	Name: string;
	Artists: StreamedArtistsDetails[];
	Album: {
		InternalId: string;
		Id: string;
		Artists: StreamedArtistsDetails[];
		ReleaseDate: TrackReleaseDate;
	};

	Raw: TrackInformation;
}
export type LoadedSongDetails = (LocalSongDetails | StreamedSongDetails)
export let SongDetails: (LoadedSongDetails | undefined) = undefined
export let HaveSongDetailsLoaded: boolean = false

const TrackInformationStore = GetExpireStore<TrackInformation>(
	"Player_TrackInformation", 2,
	{
		Duration: 2,
		Unit: "Weeks"
	},
	true
)
const SongNameFilters = [
	/\s*(?:\-|\/)\s*(?:(?:Stereo|Mono)\s*)?Remastered(?:\s*\d+)?/,
	/\s*\-\s*(?:Stereo|Mono)(?:\s*Version|\s*Mix)?/,
	/\s*\(\s*(?:Stereo|Mono)(?:\s*Mix)?\)?/
]
const LoadSongDetails = () => {
	// Remove our prior details state
	SongDetails = undefined, HaveSongDetailsLoaded = false

	// If we have no song then we have no details
	const songAtUpdate = Song
	if ((songAtUpdate === undefined) || (songAtUpdate.Type === "DJ")) {
		HaveSongDetailsLoaded = true
		SongDetailsLoadedSignal.Fire()
		return
	}

	// If we're a local song, as of now, there will be no details stored
	if (songAtUpdate.Type === "Local") {
		const localItem = SpotifyPlayer.data?.item
		SongDetails = {
			IsLocal: true,

			Name: localItem?.name ?? "",
			Album: localItem?.album?.name ?? "",
			Artists: localItem?.artists?.map(artist => artist.name)
		}, HaveSongDetailsLoaded = true
		SongDetailsLoadedSignal.Fire()

		return
	}

	// Otherwise, fetch our details
	{
		TrackInformationStore.GetItem(songAtUpdate.Id)
		.then(
			trackInformation => {
				if (trackInformation === undefined) {
					// Create our base-build
					const requestBuilder = (
						SpotifyRequestBuilder.build()
						.withHost("https://spclient.wg.spotify.com/metadata/4")
						.withPath(`/track/${songAtUpdate.InternalId}`)
						.withEndpointIdentifier(`/track/${songAtUpdate.InternalId}`)
					)

					// Mark our request-builder to default to existing promise
					requestBuilder.UseExistingPromise = true

					// Now send our request
					return (
						// SpotifyFetch(`https://api.spotify.com/v1/tracks/${songAtUpdate.Id}`)
						(requestBuilder.send() as Promise<TrackInformationResponse>)
						// Uncaught on purpose - it should rarely ever fail
						.catch(error => {console.warn(error); throw error})
						.then(
							response => {
								if (response.ok === false) {
									throw `Failed to load Track (${songAtUpdate.Id}) Information`
								}
								return response.body
							}
						)
						.then(
							(trackInformation) => {
								TrackInformationStore.SetItem(songAtUpdate.Id, trackInformation)
								return trackInformation
							}
						)
					)
				} else {
					return trackInformation
				}
			}
		)
		.then(
			trackInformation => {
				// Make sure we still have the same song active
				if (Song !== songAtUpdate) {
					return
				}

				// Filter our name of any gunk we may not want
				let transformedName = trackInformation.name
				for (const filter of SongNameFilters) {
					transformedName = transformedName.replace(filter, "")
				}

				// Update our details
				SongDetails = {
					IsLocal: false,

					ISRC: trackInformation.external_id?.find(entry => entry.type === "isrc")?.id ?? "",
					Name: transformedName,
					Artists: trackInformation.artist.map(
						artist => (
							{
								InternalId: artist.gid,
								Id: SpotifyURI.hexToId(artist.gid),
								Name: artist.name
							}
						)
					),
					Album: {
						InternalId: trackInformation.album.gid,
						Id: SpotifyURI.hexToId(trackInformation.album.gid),
						Artists: trackInformation.album.artist.map(
							artist => (
								{
									InternalId: artist.gid,
									Id: SpotifyURI.hexToId(artist.gid),
									Name: artist.name
								}
							)
						),
						ReleaseDate: trackInformation.album.date
					},

					Raw: trackInformation
				}, HaveSongDetailsLoaded = true
				SongDetailsLoadedSignal.Fire()
			}
		)
		.catch(
			error => {
				console.warn("[BeautifulLyrics] Failed to load detailed track info:", error)
				if (Song !== songAtUpdate) {
					return
				}

				SongDetails = undefined
				HaveSongDetailsLoaded = true
				SongDetailsLoadedSignal.Fire()
			}
		)
	}
}

// Handle our Lyrics
const ProviderLyricsStore = GetExpireStore<ProviderLyrics | false>(
	"Player_ProviderLyrics", 4,
	{
		Duration: 1,
		Unit: "Months"
	},
	true
)
const TransformedLyricsStore = GetExpireStore<TransformedLyrics | false>(
	"Player_TransformedLyrics", ROMANIZER_VERSION,
	{
		Duration: 1,
		Unit: "Months"
	},
	true
)

export let SongLyrics: (TransformedLyrics | undefined) = undefined
export let HaveSongLyricsLoaded: boolean = false
let activeLyricsAbortController: (AbortController | undefined) = undefined
const LoadSongLyrics = (trackQuery?: TrackQueryMetadata) => {
	// Cancel any in-flight lyrics fetch from the previous track immediately
	activeLyricsAbortController?.abort()
	activeLyricsAbortController = undefined

	// Remove our prior lyric state
	HaveSongLyricsLoaded = false, SongLyrics = undefined

	// Check if we can even possibly have lyrics
	const songAtUpdate = Song
	if ((songAtUpdate === undefined) || (songAtUpdate.Type !== "Streamed") || (trackQuery === undefined)) {
		HaveSongLyricsLoaded = true
		SongLyricsLoadedSignal.Fire()
		return
	}

	const abortController = new AbortController()
	activeLyricsAbortController = abortController

	// Now go through the process of loading our lyrics
	{
		// First determine if we have our lyrics stored already
		ProviderLyricsStore.GetItem(songAtUpdate.Id)
		.then(
			async (providerLyrics): Promise<{ lyrics: (ProviderLyrics | false); cacheableMiss: boolean } | undefined> => {
				if (abortController.signal.aborted || (Song !== songAtUpdate)) {
					return undefined
				}
				if (providerLyrics === undefined) {
					const result = await FetchLyricsForTrack(trackQuery, abortController.signal)
					if (abortController.signal.aborted || (Song !== songAtUpdate)) {
						return undefined
					}
					if (result.lyrics !== undefined) {
						await ProviderLyricsStore.SetItem(songAtUpdate.Id, result.lyrics)
						return { lyrics: result.lyrics, cacheableMiss: false }
					}
					if (result.cacheableMiss) {
						await ProviderLyricsStore.SetItem(songAtUpdate.Id, false)
					}
					return { lyrics: false, cacheableMiss: result.cacheableMiss }
				} else {
					return { lyrics: providerLyrics, cacheableMiss: (providerLyrics === false) }
				}
			}
		)
		.then(
			async (providerResult): Promise<TransformedLyrics | undefined> => {
				if ((providerResult === undefined) || abortController.signal.aborted || (Song !== songAtUpdate)) {
					return undefined
				}

				const storedTransformedLyrics = await TransformedLyricsStore.GetItem(songAtUpdate.Id)
				if (abortController.signal.aborted || (Song !== songAtUpdate)) {
					return undefined
				}

				// If we do not have anything stored for our transformed-lyrics then we need to generate it
				if (storedTransformedLyrics === undefined) {
					if (providerResult.lyrics === false) {
						// Only cache a negative miss when the provider miss was definitively cacheable
						if (providerResult.cacheableMiss) {
							TransformedLyricsStore.SetItem(songAtUpdate.Id, false)
						}
						return undefined
					}

					const transformedLyrics = await TransformProviderLyrics(providerResult.lyrics)
					if (abortController.signal.aborted || (Song !== songAtUpdate)) {
						return undefined
					}

					// Avoid poisoning TransformedLyricsStore when Kuromoji failed transiently
					const romanizationFailed = (
						(transformedLyrics as { RomanizationFailed?: boolean }).RomanizationFailed === true
					)
					if (!romanizationFailed) {
						TransformedLyricsStore.SetItem(songAtUpdate.Id, transformedLyrics)
					}

					return transformedLyrics
				} else {
					return (storedTransformedLyrics || undefined)
				}
			}
		)
		.then(
			transformedLyrics => {
				// Make sure we still have the same song active and weren't aborted
				if (abortController.signal.aborted || (Song !== songAtUpdate)) {
					return
				}

				// Update our lyrics
				SongLyrics = transformedLyrics, HaveSongLyricsLoaded = true
				SongLyricsLoadedSignal.Fire()
			}
		)
		.catch(
			error => {
				console.warn("[BeautifulLyrics] Failed to load song lyrics:", error)
				if (abortController.signal.aborted || (Song !== songAtUpdate)) {
					return
				}

				SongLyrics = undefined, HaveSongLyricsLoaded = true
				SongLyricsLoadedSignal.Fire()
			}
		)
		.finally(() => {
			if (activeLyricsAbortController === abortController) {
				activeLyricsAbortController = undefined
			}
		})
	}
}

// Wait for Spotify to be ready
OnSpotifyReady.then(
	() => {
		/*
			We override the RequestBuilder so we can store
			Send promises for track information requests.

			This is so we don't pollute the console with faulty errors/warnings
			about duplicate requests being sent around the same time.
		*/
		{
			// Reset any pending requests
			SpotifyRequestBuilder.resetPendingRequests()

			// Create our override
			const originalBuildMethod = SpotifyRequestBuilder.build

			const trackPromises = new Map<string, Promise<unknown>>()
			SpotifyRequestBuilder.build = (...buildArguments: unknown[]) => {
				const builder = originalBuildMethod.call(SpotifyRequestBuilder, ...buildArguments)
				
				const originalOnAfterSendMethod = builder.onAfterSend
				let removeTrackPromiseId: (string | undefined)
				builder.onAfterSend = (...onAfterSendArguments: unknown[]) => {
					if (removeTrackPromiseId !== undefined) {
						trackPromises.delete(removeTrackPromiseId)
					}
					return originalOnAfterSendMethod.call(builder, ...onAfterSendArguments)
				}

				const originalSendMethod = builder.send
				builder.send = (...sendArguments: unknown[]) => {
					const isTrackInformationRequest = (
						(builder.host === "https://spclient.wg.spotify.com/metadata/4")
						&& builder.path.startsWith("/track/")
						&& builder.endpointIdentifier?.startsWith("/track/")
					)

					if (isTrackInformationRequest) {
						const existingPromise = trackPromises.get(`${builder.host}${builder.path}`)
						if (existingPromise !== undefined) {
							return existingPromise
						}
					}

					const sendPromise = originalSendMethod.call(builder, ...sendArguments)
					if (isTrackInformationRequest) {
						const trackPromiseId = `${builder.host}${builder.path}`
						trackPromises.set(trackPromiseId, sendPromise)
						removeTrackPromiseId = trackPromiseId
					}

					return sendPromise
				}

				return builder
			}

			PlayerMaid.Give(
				() => SpotifyRequestBuilder.build = originalBuildMethod,
				"RequestBuilderOverride"
			)
		}

		// Handle song updates
		{
			const OnSongChange = () => {
				// Wait until we have our SpotifyPlayer data
				if (SpotifyPlayer.data?.context === undefined) {
					return PlayerMaid.Give(Defer(OnSongChange), "SongChangeUpdate")
				} else if (SpotifyPlayer.data === null) {
					if (Song !== undefined) {
						Song = undefined
						SongChangedSignal.Fire()
					}

					if (SongContext !== undefined) {
						SongContext = undefined
						SongContextChangedSignal.Fire()
					}

					return
				}

				// Make sure that this is a Song and not any other type of track
				const track = SpotifyPlayer.data.item
				if ((track === undefined) || (track === null)) {
					Song = undefined
				} else {
					const isASong = (track.type === "track")
					const isDJ = (
						(track.type === "unknown")
						&& (typeof track.provider === "string")
						&& track.provider.startsWith("narration")
					)
					if ((isASong === false) && (isDJ === false)) {
						Song = undefined
					} else {
						// Set our Timestamp to 0 immediately
						Timestamp = 0

						// Create our song-information
						const metadata = (track.metadata ?? {}) as unknown as Partial<TrackMetadata>
						const uri = (typeof track.uri === "string") ? SpotifyURI.from(track.uri) : undefined
						const isLocal = ((metadata.is_local === "true") || (track.isLocal === true))
						if (isDJ) {
							Song = Object.freeze({
								Type: "DJ",

								Uri: track.uri ?? "",
								Action: track.name ?? "",
								CoverArt: {
									Large: metadata.image_xlarge_url ?? "",
									Big: metadata.image_large_url ?? "",
									Default: metadata.image_url ?? "",
									Small: metadata.image_small_url ?? ""
								}
							})
						} else if (isLocal) {
							Song = Object.freeze({
								Type: "Local",

								Uri: track.uri ?? "",
								Duration: ((SpotifyPlayer.data.duration ?? 0) / 1000),
								CoverArt: track.images?.[0]?.url
							})
						} else if ((typeof uri?.id === "string") && (uri.id.length > 0)) {
							Song = Object.freeze({
								Type: "Streamed",

								Uri: track.uri,
								Id: uri.id,
								InternalId: SpotifyURI.idToHex(uri.id),
								Duration: ((SpotifyPlayer.data.duration ?? 0) / 1000),
								CoverArt: {
									Large: metadata.image_xlarge_url ?? "",
									Big: metadata.image_large_url ?? "",
									Default: metadata.image_url ?? "",
									Small: metadata.image_small_url ?? ""
								}
							})
						} else {
							Song = undefined
						}
					}
				}

				// Load our song details AND lyrics
				HasIsLikedLoaded = false
				LoadSongDetails()
				LoadSongLyrics(
					((Song?.Type === "Streamed") && (track !== undefined) && (track !== null))
					? {
						trackId: Song.Id,
						title: track.name ?? "",
						artists: track.artists?.map(artist => artist.name) ?? [],
						album: track.album?.name,
						durationSeconds: Song.Duration,
						coverArtUrl: Song.CoverArt.Big
					}
					: undefined
				)

				// Fire our events
				SongChangedSignal.Fire()

				// Determine if our context changed
				if ((SpotifyPlayer.data.hasContext === false) && (SongContext !== undefined)) {
					SongContext = undefined
					SongContextChangedSignal.Fire()
				} else if (
					(SongContext === undefined)
					|| (SongContext.Uri !== SpotifyPlayer.data.context.uri)
				) {
					const contextMetadata = (SpotifyPlayer.data.context.metadata ?? {}) as unknown as {
						context_description?: string;
						image_url?: string;
					}
					const baseSongContext = {
						Uri: SpotifyPlayer.data.context.uri,
						CoverArt: ((contextMetadata.image_url === "") ? undefined : contextMetadata.image_url),
						Description: contextMetadata.context_description ?? ""
					}

					if (baseSongContext.Uri === "spotify:internal:local-files") {
						SongContext = {
							Type: "LocalFiles",
							...baseSongContext
						}
					} else {
						const uri = (typeof SpotifyPlayer.data.context.uri === "string")
							? SpotifyURI.from(SpotifyPlayer.data.context.uri)
							: undefined
						if (uri?.type?.startsWith("playlist") && (typeof uri.id === "string") && (uri.id.length > 0)) {
							SongContext = {
								Type: "Playlist",
								Id: uri.id,
								...baseSongContext
							}
						} else if ((uri?.type === "album") && (typeof uri.id === "string") && (uri.id.length > 0)) {
							SongContext = {
								Type: "Album",
								Id: uri.id,
								...baseSongContext
							}
						} else {
							SongContext = {
								Type: "Other",
								...baseSongContext
							}
						}
					}

					SongContextChangedSignal.Fire()
				}
			}
			OnSongChange()
			SpotifyPlayer.addEventListener("songchange", OnSongChange)
			PlayerMaid.Give(() => SpotifyPlayer.removeEventListener("songchange", OnSongChange))
		}
		
		// Hande loop/shuffle updates
		{
			const OnUpdate = () => {
				const newIsLiked = ((Song === undefined) ? false : SpotifyPlayer.getHeart())
				if ((HasIsLikedLoaded === false) || (IsLiked !== newIsLiked)) {
					IsLiked = newIsLiked
					HasIsLikedLoaded = true
					IsLikedChangedSignal.Fire()
				}

				const newShuffleState = SpotifyPlayer.getShuffle()
				if (IsShuffling !== newShuffleState) {
					IsShuffling = newShuffleState
					IsShufflingChangedSignal.Fire()
				}

				const loopSetting = SpotifyPlayer.getRepeat()
				const newLoopMode = ((loopSetting === 0) ? "Off" : (loopSetting === 1) ? "Context" : "Song")
				if (LoopMode !== newLoopMode) {
					LoopMode = newLoopMode
					LoopModeChangedSignal.Fire()
				}
			}
			OnUpdate()
			SpotifyPlatform.PlayerAPI._events.addListener("update", OnUpdate)
			PlayerMaid.Give(() => SpotifyPlatform.PlayerAPI._events.removeListener("update", OnUpdate))
		}

		// Handle playing updates
		{
			const Update = () => {
				const state = SpotifyPlatform.PlayerAPI?._state
				const rawPaused = (
					(typeof state?.isPaused === "boolean")
					? state.isPaused
					: SpotifyPlayer.data?.isPaused
				)
				if (typeof rawPaused !== "boolean") {
					return PlayerMaid.Give(Defer(Update), "PlayingUpdate")
				}

				if (IsPlaying === rawPaused) {
					IsPlaying = !rawPaused
					IsPlayingChangedSignal.Fire()

					if (IsPlaying === false) {
						PlayerMaid.Clean("AutomaticSync")
					}
				}
			}
			Update()
			SpotifyPlayer.addEventListener("onplaypause", Update)
			SpotifyPlatform.PlayerAPI._events.addListener("update", Update)
			PlayerMaid.Give(() => {
				SpotifyPlayer.removeEventListener("onplaypause", Update)
				SpotifyPlatform.PlayerAPI._events.removeListener("update", Update)
			})
		}

		// Handle timestamp updates
		{
			const GetLivePlaybackState = (): ({
				positionSeconds: number;
				speed: number;
				isPaused: boolean;
				isBuffering: boolean;
			} | undefined) => {
				const state = SpotifyPlatform.PlayerAPI?._state
				if (
					(state === undefined)
					|| (state === null)
					|| (typeof state.positionAsOfTimestamp !== "number")
					|| !Number.isFinite(state.positionAsOfTimestamp)
				) {
					return undefined
				}

				const isPaused = (state.isPaused === true)
				const isBuffering = (state.isBuffering === true)
				const rawSpeed = (
					((typeof state.speed === "number") && Number.isFinite(state.speed) && (state.speed > 0))
					? state.speed
					: 1
				)
				const activeSpeed = (isPaused || isBuffering) ? 0 : rawSpeed
				const elapsedMs = (
					(activeSpeed > 0) && (typeof state.timestamp === "number") && Number.isFinite(state.timestamp)
					? (Math.max(0, (Date.now() - state.timestamp)) * activeSpeed)
					: 0
				)
				const totalMs = (state.positionAsOfTimestamp + elapsedMs)
				const clampedMs = (
					((typeof state.duration === "number") && Number.isFinite(state.duration) && (state.duration > 0))
					? Math.min(totalMs, state.duration)
					: totalMs
				)

				return {
					positionSeconds: Math.max(0, (clampedMs / 1000)),
					speed: activeSpeed,
					isPaused,
					isBuffering
				}
			}

			// Handle frame updating (locked to requestAnimationFrame / vsync; pauses cleanly when idle/hidden)
			let lastUpdatedAt = performance.now()
			let isLoopRunning = false
			let pauseSettleUntil = 0
			let forceSnapOnNextTick = false
			const MaxFrameDeltaSeconds = 0.1
			const DriftCorrectionThresholdSeconds = 0.08
			const SeekSnapThresholdSeconds = 0.35
			const PauseSettleDurationMs = 1500

			const StopLoop = () => {
				isLoopRunning = false
				PlayerMaid.Clean("Timestep")
			}

			const Update = () => {
				isLoopRunning = false
				if (document.hidden) {
					return
				}

				const updatedAt = performance.now()
				const rawDeltaTime = ((updatedAt - lastUpdatedAt) / 1000)
				const deltaTime = Math.min(Math.max(rawDeltaTime, 0), MaxFrameDeltaSeconds)
				lastUpdatedAt = updatedAt

				const live = GetLivePlaybackState()
				const activelyPlaying = (
					(live !== undefined)
					? (!live.isPaused && !live.isBuffering)
					: IsPlaying
				)

				if ((Song !== undefined) && (live !== undefined)) {
					const syncedTimestamp = live.positionSeconds
					let newTimestamp: (number | undefined)
					let fireDeltaTime = deltaTime
					let didSkip = false

					if (forceSnapOnNextTick) {
						forceSnapOnNextTick = false
						newTimestamp = syncedTimestamp
						fireDeltaTime = 0
						didSkip = true
						pendingSeekExpiresAt = 0
					} else if (activelyPlaying) {
						const predicted = (Timestamp + (deltaTime * live.speed))
						const drift = Math.abs(syncedTimestamp - predicted)
						if ((Timestamp < 0) || (drift >= SeekSnapThresholdSeconds) || (updatedAt <= pendingSeekExpiresAt)) {
							newTimestamp = syncedTimestamp
							fireDeltaTime = 0
							didSkip = true
							pendingSeekExpiresAt = 0
						} else if (drift >= DriftCorrectionThresholdSeconds) {
							newTimestamp = syncedTimestamp
							fireDeltaTime = deltaTime
						} else {
							newTimestamp = predicted
							fireDeltaTime = deltaTime
						}
					} else if (Math.abs(syncedTimestamp - Timestamp) > 0.05) {
						newTimestamp = syncedTimestamp
						fireDeltaTime = 0
						didSkip = true
						pendingSeekExpiresAt = 0
					} else if (updatedAt < pauseSettleUntil) {
						// Allow active springs to settle smoothly for a brief window after pausing
						TimeSteppedSignal.Fire(deltaTime, undefined)
					}

					if (newTimestamp !== undefined) {
						Timestamp = newTimestamp
						TimeSteppedSignal.Fire(fireDeltaTime, (didSkip ? true : undefined))
					}
				}

				// Keep running at display refresh while playing or settling after pause
				if ((Song !== undefined) && (activelyPlaying || (updatedAt < pauseSettleUntil))) {
					isLoopRunning = true
					PlayerMaid.Give(OnPreRender(Update), "Timestep")
				}
			}

			const EnsureLoopRunning = (snap?: boolean) => {
				if (snap) {
					forceSnapOnNextTick = true
				}
				if (document.hidden) {
					return
				}
				if (!isLoopRunning) {
					lastUpdatedAt = performance.now()
					isLoopRunning = true
					PlayerMaid.Give(OnPreRender(Update), "Timestep")
				}
			}

			const OnPlayerStateEvent = () => {
				const live = GetLivePlaybackState()
				if (live === undefined) {
					return
				}
				if (live.isPaused || live.isBuffering) {
					pauseSettleUntil = (performance.now() + PauseSettleDurationMs)
					// Sync immediately on pause or seek-while-paused
					if (Math.abs(live.positionSeconds - Timestamp) > 0.05) {
						EnsureLoopRunning(true)
					} else {
						EnsureLoopRunning(false)
					}
				} else {
					EnsureLoopRunning(false)
				}
			}

			const OnVisibilityChange = () => {
				if (document.hidden) {
					StopLoop()
				} else {
					EnsureLoopRunning(true)
				}
			}

			SpotifyPlatform.PlayerAPI._events.addListener("update", OnPlayerStateEvent)
			PlayerMaid.Give(() => SpotifyPlatform.PlayerAPI._events.removeListener("update", OnPlayerStateEvent))

			document.addEventListener("visibilitychange", OnVisibilityChange)
			PlayerMaid.Give(() => document.removeEventListener("visibilitychange", OnVisibilityChange))

			PlayerMaid.GiveItems(
				SongChangedSignal.Connect(() => EnsureLoopRunning(true)),
				IsPlayingChangedSignal.Connect(() => {
					if (!IsPlaying) {
						pauseSettleUntil = (performance.now() + PauseSettleDurationMs)
					}
					EnsureLoopRunning(false)
				})
			)

			// Start initial sync immediately
			EnsureLoopRunning(true)
		}
	}
)