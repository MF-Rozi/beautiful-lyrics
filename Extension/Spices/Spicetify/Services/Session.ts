// Imported Types
import type SpicetifyTypes from "../Types/App/Spicetify.ts"

// Web-Modules
import { Maid } from '@Universal/Modules/Maid.ts'
import { Defer, Timeout } from '@Universal/Modules/Scheduler.ts'

// Spotify Types
export type HistoryLocation = {
	pathname: string;
	search: string;
	hash: string;
	// deno-lint-ignore no-explicit-any
	state: Record<string, any>;
}

// Create our Global-Maid (keeps track of all our sub-processes)
export const GlobalMaid: Maid = new Maid()

// Development Environment Flag (useful for testing purposes)
export const IsDevelopment: boolean = (typeof import.meta?.url === "string") && import.meta.url.includes("localhost")

// Store all our Spotify Services
// deno-lint-ignore no-explicit-any
export const Spotify: typeof SpicetifyTypes = (globalThis as any).Spicetify
export let SpotifyPlayer: typeof SpicetifyTypes.Player
export let SpotifyPlatform: typeof SpicetifyTypes.Platform
export let SpotifyHistory: {
	push: ((path: HistoryLocation | string) => void);
	replace: ((path: HistoryLocation | string) => void);
	goBack: (() => void);
	goForward: (() => void);
	listen: ((listener: (location: HistoryLocation) => void) => () => void);
	location: HistoryLocation;
	entries: HistoryLocation[];
}
export let SpotifyPlaybar: typeof Spotify.Playbar
// deno-lint-ignore no-explicit-any
export let SpotifySnackbar: any
export let SpotifyInternalFetch: typeof SpicetifyTypes.CosmosAsync
export let SpotifyURI: typeof SpicetifyTypes.URI
export let SpotifyRequestBuilder: typeof SpicetifyTypes.Platform.RequestBuilder

// Handle Spotify loaded process
let MakeSpotifyReady: () => void
const SpotifyReadyPromise: Promise<void> = new Promise(resolve => MakeSpotifyReady = resolve)
export const OnSpotifyReady = SpotifyReadyPromise
{
	const CheckForServices = () => {
		// Update our service references
		SpotifyPlayer = Spotify.Player
		SpotifyPlatform = Spotify.Platform
		SpotifyHistory = SpotifyPlatform?.History
		SpotifyPlaybar = Spotify.Playbar
		// deno-lint-ignore no-explicit-any
		SpotifySnackbar = (Spotify as any).Snackbar
		SpotifyInternalFetch = Spotify.CosmosAsync
		SpotifyURI = Spotify.URI

		// Determine if we have all our services
		if (
			(SpotifyPlayer === undefined)
			|| (SpotifyPlatform === undefined)
			|| (SpotifyHistory === undefined)
			|| (SpotifyPlaybar === undefined)
			|| (SpotifySnackbar === undefined)
			|| (SpotifyInternalFetch === undefined)
			|| (SpotifyURI === undefined)
		) {
			GlobalMaid.Give(Defer(CheckForServices))
			return
		}

		if (SpotifyRequestBuilder === undefined) {
			// If everything else loaded, our Platform.RequestBuilder should be as well
			SpotifyRequestBuilder = SpotifyPlatform.RequestBuilder

			// Couldn't find it directly so we'll have to search for it (older versions of Spotify primarily)
			if (SpotifyRequestBuilder === undefined) {
				const stack: Record<string, unknown>[] = [Spotify]
				const seenInStack = new Set()
				while (stack.length > 0) {
					const searchIn = stack.pop()!
					for (
						const key
						of [
							...Object.getOwnPropertyNames(searchIn),
							...Object.getOwnPropertyNames(Object.getPrototypeOf(searchIn) || [])
						]
					) {
						// It's possible that indexing into the object will throw an error
						try {
							const value = searchIn[key]
							if (seenInStack.has(value)) {
								continue
							} else if ((value === null) || (value === undefined)) {
								continue
							} else if (typeof value === "object") {
								const prototype = Object.getPrototypeOf(value)
								if (
									(typeof(prototype.resetPendingRequests) === "function")
									&& (typeof(prototype.build) === "function")
									&& (typeof((value as Record<string, unknown>).pendingRequests) === "object")
								) {
									SpotifyRequestBuilder = value
									break
								}
			
								stack.push(value as Record<string, unknown>)
							}
				
							seenInStack.add(value)
						} catch (_) { /* Do nothing */ }
					}

					if (SpotifyRequestBuilder !== undefined) {
						break
					}
				}
			}

			// Failed to find the SpotifyRequestBuilder
			if (SpotifyRequestBuilder === undefined) {
				console.warn("Failed to find SpotifyRequestBuilder")
				GlobalMaid.Give(Defer(CheckForServices))
				return
			}
		}

		GlobalMaid.Give(Defer(MakeSpotifyReady))
	}
	CheckForServices()
}

// Handle token-fetching
type TokenProviderResponse = {
	accessToken: string,
	expiresAtTime: number,
	tokenType: "Bearer"
}
const MaxTokenFetchRetries = 3
const TokenRetryBaseDelayMs = 250
let tokenProviderResponse: (TokenProviderResponse | undefined)
let accessTokenPromise: Promise<string> | undefined

const FetchSpotifyAccessTokenWithRetry = (attempt: number): Promise<string> => {
	if (SpotifyInternalFetch === undefined) {
		return Promise.reject(new Error("SpotifyInternalFetch is not ready"))
	}

	return (
		SpotifyInternalFetch.get("sp://oauth/v2/token")
		.then(
			(result: TokenProviderResponse) => {
				if (!result || (typeof result.accessToken !== "string") || (result.accessToken.length === 0)) {
					throw new Error("Invalid access token response")
				}
				const expiresAtTime = Number(result.expiresAtTime)
				const timeUntilRefresh = Number.isFinite(expiresAtTime)
					? Math.max(0, ((expiresAtTime - Date.now()) / 1000))
					: 0
				if (timeUntilRefresh <= 2) {
					tokenProviderResponse = undefined
					if (attempt >= MaxTokenFetchRetries) {
						throw new Error("Access token expired immediately after refresh")
					}
					return (
						new Promise<void>(resolve => GlobalMaid.Give(Timeout(timeUntilRefresh, resolve)))
						.then(() => FetchSpotifyAccessTokenWithRetry(attempt + 1))
					)
				}
				tokenProviderResponse = {
					...result,
					expiresAtTime
				}
				return result.accessToken
			}
		)
		.catch(
			(error: unknown) => {
				const message = (error instanceof Error) ? error.message : String(error)
				// Means this method of fetching the token is not valid in the used version of Spotify
				if (message.includes("Resolver not found")) {
					const session = SpotifyPlatform?.Session
					if ((session?.accessToken === undefined) || (session.accessToken.length === 0)) {
						console.warn("Failed to find SpotifyPlatform.Session for fetching token")
						throw new Error("Failed to find SpotifyPlatform.Session for fetching token")
					}
					const expiresAtTime = Number(session.accessTokenExpirationTimestampMs)
					const timeUntilRefresh = Number.isFinite(expiresAtTime)
						? Math.max(0, ((expiresAtTime - Date.now()) / 1000))
						: 0
					if (timeUntilRefresh <= 2) {
						tokenProviderResponse = undefined
						if (attempt >= MaxTokenFetchRetries) {
							throw new Error("SpotifyPlatform.Session access token expired")
						}
						return (
							new Promise<void>(resolve => GlobalMaid.Give(Timeout(timeUntilRefresh, resolve)))
							.then(() => FetchSpotifyAccessTokenWithRetry(attempt + 1))
						)
					}
					tokenProviderResponse = {
						accessToken: session.accessToken,
						expiresAtTime,
						tokenType: "Bearer"
					}
					return tokenProviderResponse.accessToken
				}

				if (attempt >= MaxTokenFetchRetries) {
					throw error
				}

				const backoffSeconds = ((TokenRetryBaseDelayMs * Math.pow(2, attempt)) / 1000)
				return (
					new Promise<void>(resolve => GlobalMaid.Give(Timeout(backoffSeconds, resolve)))
					.then(() => FetchSpotifyAccessTokenWithRetry(attempt + 1))
				)
			}
		)
	)
}

export const GetSpotifyAccessToken = (): Promise<string> => {
	// Determine if we're close to refreshing (meaning we should wait until then)
	if (tokenProviderResponse !== undefined) {
		const timeUntilRefresh = Math.max(0, ((tokenProviderResponse.expiresAtTime - Date.now()) / 1000))
		if (timeUntilRefresh <= 2) {
			tokenProviderResponse = undefined
			accessTokenPromise = undefined
			const trackedPromise: Promise<string> = (
				new Promise<void>(resolve => GlobalMaid.Give(Timeout(timeUntilRefresh, resolve)))
				.then(() => FetchSpotifyAccessTokenWithRetry(0))
				.then(
					token => token,
					error => {
						if (accessTokenPromise === trackedPromise) {
							accessTokenPromise = undefined
						}
						throw error
					}
				)
			)
			accessTokenPromise = trackedPromise
			return trackedPromise
		}
		return Promise.resolve(tokenProviderResponse.accessToken)
	}

	// If we already have an access-token promise, return it
	if (accessTokenPromise !== undefined) {
		return accessTokenPromise
	}

	// Otherwise, fetch a new access-token
	const trackedPromise: Promise<string> = FetchSpotifyAccessTokenWithRetry(0).then(
		token => token,
		error => {
			if (accessTokenPromise === trackedPromise) {
				accessTokenPromise = undefined
			}
			throw error
		}
	)
	accessTokenPromise = trackedPromise
	return trackedPromise
}

// Allows for Spotify API requests to be made without CosmosASYNC (which doesn't support all endpoints anymore)
export const SpotifyFetch = (url: string): Promise<Response> => {
	return (
		GetSpotifyAccessToken()
		.then(
			accessToken => fetch(
				url,
				{
					headers: {
						"Authorization": `Bearer ${accessToken}`,
						"Spotify-App-Version": SpotifyPlatform.version,
						"App-Platform": SpotifyPlatform.PlatformData.app_platform
					}
				}
			)
		)
	)
}

// Easy way to show a custom HTML notification
export const ShowNotification = (
	html: string, variant: ("info" | "success" | "warning" | "error" | "default"),
	hideAfter: number
): void => {
	SpotifySnackbar.enqueueSnackbar(
		Spotify.React.createElement(
			"div",
			{
				dangerouslySetInnerHTML: {
					__html: html.trim()
				}
			}
		), {
			variant: variant,
			autoHideDuration: (hideAfter * 1000)
		}
	)
}