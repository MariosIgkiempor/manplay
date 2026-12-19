import { useSyncExternalStore } from "react";
import type { TrackMenu } from "#/lib/track-menu.tsx";

/**
 * The songs the phone's song sheet is open for, with what their menu offers there, or null while
 * it is shut. One sheet for the whole app, so a row's long press only says what it was on.
 */
let shown: TrackMenu | null = null;
const listeners = new Set<() => void>();

function set(next: TrackMenu | null) {
	shown = next;
	for (const listener of listeners) {
		listener();
	}
}

/** Opens the song sheet for a song, or the songs chosen, as a long press on them does. */
export const openSongSheet = (menu: TrackMenu) => set(menu);

export const closeSongSheet = () => set(null);

/** What the song sheet is open for. */
export function useSongSheet(): TrackMenu | null {
	return useSyncExternalStore(
		(listener) => {
			listeners.add(listener);
			return () => listeners.delete(listener);
		},
		() => shown,
		() => shown,
	);
}
