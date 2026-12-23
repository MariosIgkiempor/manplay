import { useEffect, useRef } from "react";
import type { Control, PerformState } from "#/lib/api.ts";
import { useKeyScope } from "#/lib/keys.ts";
import type { PerformFeed } from "#/lib/perform-feed.ts";
import { keyPlay } from "#/lib/perform-keys.ts";
import type { ShortcutId } from "#/lib/shortcuts.ts";
import { shortcutFor } from "#/lib/use-shortcuts.ts";

/**
 * Plays the decks from the keyboard while the performance page is open. Cue and a hot cue last
 * as long as their key is held.
 */
export function usePerformKeys(feed: PerformFeed, send: (control: Control) => void) {
	/** What each key held down sends when it comes up, by the key's place on the keyboard. */
	const held = useRef(new Map<string, Control>());
	/** The crossfader as a key last put it, and the report that did not have it yet. */
	const crossfaded = useRef<{ was: PerformState; to: PerformState["crossfader"] } | null>(null);
	const playKey = (shortcut: ShortcutId, e: KeyboardEvent, state: PerformState) => {
		// Presses can come faster than reports; each goes on from the last.
		const ahead = crossfaded.current?.was === state ? crossfaded.current.to : state.crossfader;
		const play = keyPlay(shortcut, { ...state, crossfader: ahead });
		if (!play || (e.repeat && !play.repeats)) {
			return;
		}
		send(play.press);
		if (play.press.kind === "crossfader") {
			crossfaded.current = { was: state, to: play.press.position };
		}
		if (play.release) {
			held.current.set(e.code, play.release);
		}
	};
	useKeyScope({
		name: "Perform: the decks",
		layer: "overlay",
		onKey: (e) => {
			const shortcut = shortcutFor(e, "perform");
			if (shortcut === null) {
				return false;
			}
			const state = feed.latest()?.state;
			if (state !== undefined) {
				playKey(shortcut.id, e, state);
			}
			return true;
		},
	});
	useEffect(() => {
		const down = held.current;
		const releaseAll = () => {
			for (const release of down.values()) {
				send(release);
			}
			down.clear();
		};
		const onKeyUp = (e: KeyboardEvent) => {
			// macOS never says that a key came up while ⌘ is held.
			if (e.key === "Meta") {
				releaseAll();
				return;
			}
			const release = down.get(e.code);
			if (release) {
				down.delete(e.code);
				send(release);
			}
		};
		window.addEventListener("keyup", onKeyUp);
		window.addEventListener("blur", releaseAll);
		return () => {
			window.removeEventListener("keyup", onKeyUp);
			window.removeEventListener("blur", releaseAll);
			releaseAll();
		};
	}, [send]);
}
