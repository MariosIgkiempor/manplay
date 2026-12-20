import { useSyncExternalStore } from "react";

/**
 * Whether the page's songs are being chosen with a finger before any is: from its `⋯`, until Done
 * or another page. One flag, as a page has one list; songs chosen from a song's own menu need none.
 */
let choosing = false;
const listeners = new Set<() => void>();

function set(next: boolean) {
	if (next !== choosing) {
		choosing = next;
		for (const listener of listeners) {
			listener();
		}
	}
}

export const startChoosing = () => set(true);
export const stopChoosing = () => set(false);

export function useChoosingSongs(): boolean {
	return useSyncExternalStore(
		(listener) => {
			listeners.add(listener);
			return () => listeners.delete(listener);
		},
		() => choosing,
		() => choosing,
	);
}
