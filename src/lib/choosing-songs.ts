import { useSyncExternalStore } from "react";

/** Names the playlist the songs being chosen are for. */
export type PlaylistName = string;

/**
 * Whether the page's songs are being chosen with a finger before any is: from its Select, until
 * Done or another page. One state, as a page has one list; songs chosen from a song's own menu
 * need none. `into` is the empty playlist that asked for them, if one did.
 */
let choosing: { into: PlaylistName | null } | null = null;
const listeners = new Set<() => void>();

function set(next: typeof choosing) {
	if (next !== choosing) {
		choosing = next;
		for (const listener of listeners) {
			listener();
		}
	}
}

export const startChoosing = (into: PlaylistName | null = null) => set({ into });
export const stopChoosing = () => set(null);

export function useChoosingSongs() {
	return useSyncExternalStore(
		(listener) => {
			listeners.add(listener);
			return () => listeners.delete(listener);
		},
		() => choosing,
		() => choosing,
	);
}
