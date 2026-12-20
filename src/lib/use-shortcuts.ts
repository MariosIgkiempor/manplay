import { useEffect, useRef, useSyncExternalStore } from "react";
import { keyTakenElsewhere } from "#/lib/keyboard.ts";
import { isMac } from "#/lib/platform.ts";
import {
	actionFor,
	type Bindings,
	chordLabel,
	type Overrides,
	parseOverrides,
	resolveBindings,
	type ShortcutId,
	type ShortcutScope,
	shortcutDef,
} from "#/lib/shortcuts.ts";

/** Kept on this computer only: keys suit the keyboard in front of you, not the library. */
const KEY = "manplay.shortcuts";

function load(): Overrides {
	try {
		return parseOverrides(localStorage.getItem(KEY));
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
			localStorage.removeItem(KEY);
		} else {
			localStorage.setItem(KEY, JSON.stringify(next));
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

/** Actions whose keys do nothing for now, with how many holders each has. */
const held = new Map<ShortcutId, number>();

/**
 * Makes the keys of `ids` do nothing until the returned function is called: the player's, while
 * the performance page plays the decks and the player must stay quiet.
 */
export function holdShortcuts(ids: readonly ShortcutId[]): () => void {
	for (const id of ids) {
		held.set(id, (held.get(id) ?? 0) + 1);
	}
	return () => {
		for (const id of ids) {
			const holders = (held.get(id) ?? 1) - 1;
			if (holders > 0) {
				held.set(id, holders);
			} else {
				held.delete(id);
			}
		}
	};
}

/** Which action of `scope` a key press means, with the current keys, or null. */
export function shortcutFor(
	e: KeyboardEvent,
	scope: ShortcutScope,
): { id: ShortcutId; alt: boolean } | null {
	const action = recording ? null : actionFor(bindings, e, scope);
	return action !== null && held.has(action.id) ? null : action;
}

/** Whether a key press is `id`'s shortcut. */
export function isShortcut(
	e: KeyboardEvent,
	id: ShortcutId,
	scope: ShortcutScope = "app",
): boolean {
	return shortcutFor(e, scope)?.id === id;
}

/** An action's first key as this platform writes it (`⌘K`, `Ctrl+K`), or null when unbound. */
export function useShortcutLabel(id: ShortcutId): string | null {
	const first = useBindings().get(id)?.[0];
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

/**
 * Whether an app shortcut's key press should run here. A key taken elsewhere (typing, a dialog, a
 * focused list) is left alone, except the ⌘ keys of an `anywhere` action, which work from a field
 * too, like ⌘K. A bare key of an `anywhere` action (/ for page search) still gives way to a field.
 */
export function appKeyRunsHere(e: KeyboardEvent, id: ShortcutId): boolean {
	if (e.defaultPrevented) {
		return false;
	}
	const withMod = e.metaKey || e.ctrlKey;
	if (withMod && shortcutDef(id).anywhere) {
		return true;
	}
	return !keyTakenElsewhere(e);
}

/**
 * Runs `run` when `id`'s key is pressed anywhere, unless the key is taken there (typing, a dialog,
 * a focused list); see `appKeyRunsHere`.
 */
export function useShortcut(id: ShortcutId, run: () => void) {
	const latest = useRef(run);
	latest.current = run;
	useEffect(() => {
		const onKey = (e: KeyboardEvent) => {
			if (!isShortcut(e, id) || !appKeyRunsHere(e, id)) {
				return;
			}
			e.preventDefault();
			latest.current();
		};
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	}, [id]);
}
