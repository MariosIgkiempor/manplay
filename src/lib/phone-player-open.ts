import { useSyncExternalStore } from "react";

/**
 * What the full player shows over its controls: the song's cover, its grid and cue editor, or
 * the songs waiting after it.
 */
export type PhonePlayerView = "cover" | "deck" | "queue";

interface PhonePlayer {
	open: boolean;
	view: PhonePlayerView;
}

let player: PhonePlayer = { open: false, view: "cover" };
const listeners = new Set<() => void>();

/** Opens, closes or turns the full player that covers the app on a phone. */
export function setPhonePlayer(change: Partial<PhonePlayer>) {
	player = { ...player, ...change };
	for (const listener of listeners) {
		listener();
	}
}

/** How the phone's full player stands. Shared, so "Edit grid & cues…" can open it on the deck. */
export function usePhonePlayer(): PhonePlayer {
	return useSyncExternalStore(
		(listener) => {
			listeners.add(listener);
			return () => listeners.delete(listener);
		},
		() => player,
		() => player,
	);
}
