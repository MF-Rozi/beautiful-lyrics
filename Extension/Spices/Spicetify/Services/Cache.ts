// Spicetify Services
import { IsDevelopment } from "./Session.ts"

// Configuration Types
export type ExpirationSettings = {
	Duration: number;
	Unit: ("Weeks" | "Months");
}

// Instant Store Types
type InstantStoreItems = Record<string, unknown>
type InstantStore = {
	Version: number;
	Items: InstantStoreItems;
}

// Expire Store Types
type ExpireItem<C> = {
	ExpiresAt: number;
	CacheVersion: number;

	Content: C;
}

// Instant Store
type InstantStoreInterface<Items> = {
	Items: Items;
	SaveChanges: () => void;
}

const RetrievedInstantStores: Set<string> = new Set()
export const GetInstantStore = <InstantStoreTemplate extends InstantStoreItems>(
	storeName: string, version: number,
	template: InstantStoreTemplate,
	forceNewData?: true
): Readonly<InstantStoreInterface<InstantStoreTemplate>> => {
	// Make sure we can't get the same store twice
	if (RetrievedInstantStores.has(storeName)) {
		throw new Error(`Can't retrieve InstantStore (${storeName}) twice.`)
	}
	RetrievedInstantStores.add(storeName)

	// Retrieve our store
	let store: InstantStore = (undefined as unknown as InstantStore)
	{
		if ((IsDevelopment === false) || (forceNewData === undefined)) {
			try {
				const serializedStore = localStorage.getItem(storeName)
				if (serializedStore !== null) {
					const parsedStore = JSON.parse(serializedStore) as InstantStore
					if (
						(parsedStore !== null)
						&& (typeof parsedStore === "object")
						&& (parsedStore.Version === version)
						&& (parsedStore.Items !== null)
						&& (typeof parsedStore.Items === "object")
					) {
						store = parsedStore
					}
				}
			} catch (error) {
				console.warn(`Failed to read InstantStore (${storeName}):`, error)
			}
		}

		if (store === undefined) {
			store = {
				Version: version,
				Items: JSON.parse(JSON.stringify(template))
			}
		} else {
			const templateChecks: [Record<string, unknown>, Record<string, unknown>, string][] = [[store, template, storeName]]
			while (templateChecks.length > 0) {
				const [check, against, path] = templateChecks.pop()!
				for (const key in against) {
					const checkValue = check[key]
					const againstValue = against[key]
					if (checkValue === undefined) {
						check[key] = JSON.parse(JSON.stringify(againstValue))
					} else {
						const checkValueType = typeof checkValue
						if (checkValueType !== (typeof againstValue)) {
							throw new Error(`Template Type mismatch for "${`${path}.${key}`}"`)
						} else if (checkValueType === "object") {
							templateChecks.push(
								[
									checkValue as Record<string, unknown>,
									againstValue as Record<string, unknown>,
									`${path}.${key}`
								]
							)
						}
					}
				}
			}
		}
	}

	// Finally, return our public interface
	return Object.freeze(
		{
			Items: store.Items as InstantStoreTemplate,
			SaveChanges: () => {
				try {
					localStorage.setItem(storeName, JSON.stringify(store))
				} catch (error) {
					console.warn(`Failed to save InstantStore (${storeName}):`, error)
				}
			}
		}
	)
}

// Dynamic Store
export const GetDynamicStoreItem = <I>(storeName: string, itemName: string): (I | undefined) => (
	(localStorage.getItem(`${storeName}:${itemName}`) as unknown as I)
	?? undefined
)
export const SetDynamicStoreItem = (storeName: string, itemName: string, content: string): void => (
	localStorage.setItem(`${storeName}:${itemName}`, content)
)

// Expire Store
const ComputeExpirationTimestamp = (
	settings: ExpirationSettings,
	now: Date = new Date()
): number => {
	const expireAtDate = new Date(now.getTime())
	if (settings.Unit === "Weeks") {
		expireAtDate.setDate(expireAtDate.getDate() + (settings.Duration * 7))
	} else {
		const targetYear = expireAtDate.getFullYear()
		const targetMonthIndex = expireAtDate.getMonth() + settings.Duration
		const originalDay = expireAtDate.getDate()
		const daysInTargetMonth = new Date(targetYear, targetMonthIndex + 1, 0).getDate()
		// Set day to 1 before changing year/month to prevent JS Date rollover overflow
		expireAtDate.setDate(1)
		expireAtDate.setFullYear(targetYear, targetMonthIndex, Math.min(originalDay, daysInTargetMonth))
	}
	return expireAtDate.getTime()
}

const GetFromCacheAPI = async <C>(storeName: string, itemName: string): Promise<C | undefined> => {
	try {
		if (typeof caches === "undefined") {
			return undefined
		}
		const cache = await caches.open(storeName)
		const response = await cache.match(`/${itemName}`)
		if (response === undefined) {
			return undefined
		}
		return (await response.json()) as C
	} catch (error) {
		console.warn(`Failed to read Cache API (${storeName}/${itemName}):`, error)
		return undefined
	}
}
const UpdateCacheAPI = async (storeName: string, itemName: string, content: unknown): Promise<void> => {
	try {
		if (typeof caches === "undefined") {
			return
		}
		const cache = await caches.open(storeName)
		await cache.put(
			`/${itemName}`,
			new Response(
				JSON.stringify(content),
				{
					headers: {
						'Content-Type': 'application/json'
					}
				}
			)
		)
	} catch (error) {
		console.warn(`Failed to Update Cache API (${storeName}/${itemName})`)
		console.error(error)
	}
}

type ExpireStoreInterface<ItemType> = {
	GetItem: (itemName: string) => Promise<ItemType | undefined>;
	SetItem: (itemName: string, content: ItemType) => Promise<ItemType>;
}

const RetrievedExpireStores: Set<string> = new Set()
export const GetExpireStore = <ItemType>(
	storeName: string, version: number,
	itemExpirationSettings: ExpirationSettings,
	forceNewData?: true
): Readonly<ExpireStoreInterface<ItemType>> => {
	// Make sure we can't get the same store twice
	if (RetrievedExpireStores.has(storeName)) {
		throw new Error(`Can't retrieve ExpireStore (${storeName}) twice.`)
	}

	// Return our public interface
	return Object.freeze(
		{
			GetItem: (itemName: string) => (
				(IsDevelopment && forceNewData) ? Promise.resolve(undefined)
				: (
					GetFromCacheAPI<ExpireItem<ItemType>>(storeName, itemName)
					.then(
						expireItem => {
							// If we don't have a valid item then just force-return
							if ((expireItem === undefined) || (expireItem === null) || (typeof expireItem !== "object")) {
								return undefined
							}
			
							// Check if we're on the same version
							if (expireItem.CacheVersion !== version) {
								return undefined
							}
			
							// Check if we're expired
							if ((typeof expireItem.ExpiresAt !== "number") || (expireItem.ExpiresAt < Date.now())) {
								return undefined
							}
			
							// Otherwise, return our content
							return expireItem.Content
						}
					)
				)
			),
			SetItem: (itemName: string, content: ItemType) => {
				// Determine when we expire
				const expireAt = ComputeExpirationTimestamp(itemExpirationSettings)
	
				// Create our expire-item
				const expireItem: ExpireItem<ItemType> = {
					ExpiresAt: expireAt,
					CacheVersion: version,
	
					Content: content
				}
	
				// Store ourselves
				return UpdateCacheAPI(
					storeName,
					itemName, expireItem
				).then(() => content)
			}
		}
	)
}