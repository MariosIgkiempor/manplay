import { useSyncExternalStore } from "react";
import type { Reach } from "#/lib/key-routing.ts";
import { reachAllows, useKeyScope } from "#/lib/keys.ts";
import { isMac } from "#/lib/platform.ts";
import {
	actionFor,
	type Bindings,
	chordLabel,
	isPlayerKey,
	type Overrides,
	parseOverrides,
	resolveBindings,
	type ShortcutId,
	type ShortcutScope,
	shortcutDef,
} from "#/lib/shortcuts.ts";
import { isWaveformShown } from "#/lib/use-waveform-shown.ts";

/** Kept on this computer only: keys suit the keyboard in front of you, not the library. */
export const SHORTCUTS_KEY = "manplay.shortcuts";

function load(): Overrides {
	try {
		return parseOverrides(localStorage.getItem(SHORTCUTS_KEY));
	} catch {
		return {};
	}
}

let overrides = load();
let bindings = resolveBindings(overrides);
const listeners = new Set<() => void>();
/** While Settings records a key, no shortcut runs. */
let recording = false;

export function setRecording(on: boolean) {
	recording = on;
}

/** Whether Settings is recording a key, so no key should act. */
export function isRecording(): boolean {
	return recording;
}

export function getOverrides(): Overrides {
	return overrides;
}

export function setOverrides(next: Overrides) {
	overrides = next;
	bindings = resolveBindings(next);
	try {
		if (Object.keys(next).length === 0) {
			localStorage.removeItem(SHORTCUTS_KEY);
		} else {
			localStorage.setItem(SHORTCUTS_KEY, JSON.stringify(next));
		}
	} catch {
		// Not remembered; the keys still apply until the app closes.
	}
	for (const listener of listeners) {
		listener();
	}
}

const subscribe = (listener: () => void) => {
	listeners.add(listener);
	return () => listeners.delete(listener);
};
const defaults = resolveBindings({});

/** Every action's keys now. */
export function useBindings(): Bindings {
	return useSyncExternalStore(
		subscribe,
		() => bindings,
		() => defaults,
	);
}

/**
 * Whether a key press is a player key heard now (`isPlayerKey`): the player's always, the grid
 * editor's while the waveform shows.
 */
export function isPlayerPress(e: KeyboardEvent): boolean {
	if (recording) {
		return false;
	}
	const app = actionFor(bindings, e, "app");
	if (app !== null && isPlayerKey(shortcutDef(app.id))) {
		return true;
	}
	return isWaveformShown() && actionFor(bindings, e, "deck") !== null;
}

/**
 * Which action of `scope` a key press means, with the current keys, or null. A song list and the
 * file browser never get a player key, even one chosen for them too: the player has it first.
 */
export function shortcutFor(
	e: KeyboardEvent,
	scope: ShortcutScope,
): { id: ShortcutId; fine: boolean } | null {
	if (recording || ((scope === "list" || scope === "files") && isPlayerPress(e))) {
		return null;
	}
	return actionFor(bindings, e, scope);
}

/** Whether a key press is `id`'s shortcut. */
export function isShortcut(
	e: KeyboardEvent,
	id: ShortcutId,
	scope: ShortcutScope = "app",
): boolean {
	return shortcutFor(e, scope)?.id === id;
}

/** An action's first key as this platform writes it (`⌘K`, `Ctrl+K`), or null when it has none. */
export function useShortcutLabel(id: ShortcutId | null): string | null {
	const bound = useBindings();
	const first = id === null ? undefined : bound.get(id)?.[0];
	const mac = useMacLabels();
	return first === undefined ? null : chordLabel(first, mac);
}

const neverChanges = () => () => undefined;

/**
 * Whether to write keys the Mac way. Markup made ahead of time uses Mac wording, so this starts
 * there and switches to this platform's once the page is live (as `useKeyLabel` does).
 */
export function useMacLabels(): boolean {
	return useSyncExternalStore(
		neverChanges,
		() => isMac,
		() => true,
	);
}

/** " (K)" for a key, "" without one: to end a sentence in a tooltip. */
export const keyHint = (label: string | null): string => (label === null ? "" : ` (${label})`);

/** `text` with the action's key in brackets after it, for a tooltip: "Tap the tempo (T)". */
export function useShortcutHint(id: ShortcutId, text: string): string {
	return `${text}${keyHint(useShortcutLabel(id))}`;
}

/** Whether a key press is `id`'s shortcut and `reach` lets it run (`key-routing.ts`). */
export function shortcutRuns(e: KeyboardEvent, id: ShortcutId, reach: Reach): boolean {
	const def = shortcutDef(id);
	return isShortcut(e, id, def.scope) && reachAllows(reach, def, e.metaKey || e.ctrlKey);
}

/**
 * Runs `run` on `id`'s key, from anywhere the key reaches the app: not while typing (but for the
 * ⌘ keys of an `anywhere` action, like ⌘K) and not under an open question. A player key comes
 * before the panes and lists; any other waits until the active pane or a song list left the key
 * (`key-routing.ts`).
 */
export function useShortcut(id: ShortcutId, run: () => void) {
	useKeyScope({
		name: id,
		layer: isPlayerKey(shortcutDef(id)) ? "player" : "app",
		onKey: (e, reach) => {
			if (!shortcutRuns(e, id, reach)) {
				return false;
			}
			run();
			return true;
		},
	});
}
