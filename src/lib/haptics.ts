import { type Feel, phoneHaptic } from "#/lib/api.ts";

const TOUCH = "(pointer: coarse)";

/**
 * A tap the finger feels, where the app is used with one: `press` as a long press opens something,
 * `tick` as a drag gets far enough that letting go acts, `done` and `failed` as an action ends.
 * A plain tap on a button has none, as on the rest of an iPhone.
 */
export function feel(what: Feel) {
	if (window.matchMedia(TOUCH).matches) {
		// Only a feeling: failing leaves nothing to say.
		phoneHaptic(what).catch(() => undefined);
	}
}
