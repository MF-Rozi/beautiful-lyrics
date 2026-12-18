// Type Imports
import type KuromojiType from "npm:@types/kuromoji@^0.1.3"
import type { Tokenizer, IpadicFeatures } from "npm:@types/kuromoji@^0.1.3"

// Language Module
import ImportedKuromoji from "./Kuromoji.js"
const Kuromoji = (ImportedKuromoji as unknown as typeof KuromojiType)

// Retry backoff settings for transient CDN failures
const BaseInitRetryCooldownMs = 30_000
const MaxInitRetryCooldownMs = 300_000

// Export our Kuromoji Analyzer (required format so we can be passed into Kuroshiro)
let Analyzer: (Tokenizer<IpadicFeatures> | undefined)
let InitPromise: (Promise<void> | undefined)
let LastInitFailureAt = 0
let ConsecutiveInitFailures = 0
let LastInitError: unknown = undefined

export const init = (): Promise<void> => {
	if (Analyzer !== undefined) {
		return Promise.resolve()
	}
	if (InitPromise !== undefined) {
		return InitPromise
	}
	if (LastInitFailureAt > 0) {
		const cooldownMs = Math.min(
			BaseInitRetryCooldownMs * (2 ** Math.max(0, ConsecutiveInitFailures - 1)),
			MaxInitRetryCooldownMs
		)
		const remainingMs = (cooldownMs - (Date.now() - LastInitFailureAt))
		if (remainingMs > 0) {
			return Promise.reject(
				LastInitError ?? new Error(`Kuromoji initialization paused for ${Math.ceil(remainingMs / 1000)}s after failure`)
			)
		}
	}

	let settled = false
	const currentPromise = new Promise<void>(
		(resolve, reject) => {
			const handleFailure = (error: unknown) => {
				settled = true
				InitPromise = undefined
				LastInitFailureAt = Date.now()
				ConsecutiveInitFailures += 1
				LastInitError = error
				reject(error)
			}

			try {
				Kuromoji.builder(
					{
						dicPath: "https://cdn.jsdelivr.net/npm/kuromoji@0.1.2/dict"
					}
				).build(
					(error, analyzer) => {
						if (error) {
							return handleFailure(error)
						}

						settled = true
						Analyzer = analyzer
						InitPromise = undefined
						LastInitFailureAt = 0
						ConsecutiveInitFailures = 0
						LastInitError = undefined
						resolve()
					}
				)
			} catch (error) {
				handleFailure(error)
			}
		}
	)
	if (!settled) {
		InitPromise = currentPromise
	}
	return currentPromise
}
export const parse = (text = ""): Promise<IpadicFeatures[]> => {
	if ((text.trim() === "") || (Analyzer === undefined)) {
		return Promise.resolve([])
	}

	// deno-lint-ignore no-explicit-any
	const result = Analyzer.tokenize(text) as any[]
	for(const token of result) {
		token.verbose = {
			word_id: token.word_id,
			word_type: token.word_type,
			word_position: token.word_position
		}
		delete token.word_id
		delete token.word_type
		delete token.word_position
	}

	return Promise.resolve(result)
}