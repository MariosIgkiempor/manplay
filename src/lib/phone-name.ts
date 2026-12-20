import { useSyncExternalStore } from "react";
import type { Scope } from "#/lib/api.ts";

/** A name a phone asks for: for a new playlist or tag, or another one for an old. */
export interface NameAsk {
	title: string;
	/** The name it has now; none for something new. */
	initial?: string;
	/** It can go without a name of its own, as a hot cue does. */
	mayBeBlank?: boolean;
	/** Cleans the typed name; null when it cannot be used. */
	parse: (raw: string) => string | null;
	/** `scope` is who gets something new, when the person chose. */
	onName: (name: string, scope: Scope | undefined) => unknown;
}

export const nonBlankName = (raw: string) => raw.trim() || null;

let asked: NameAsk | null = null;
const listeners = new Set<() => void>();

function setAsked(ask: NameAsk | null) {
	asked = ask;
	for (const listener of listeners) {
		listener();
	}
}

/** Asks for a name in the phone's one name sheet, wherever the thing to name is shown. */
export const askName = (ask: NameAsk) => setAsked(ask);

export const closeNameSheet = () => setAsked(null);

/** The name being asked for. The phone's frame draws the sheet for it. */
export function useNameAsk(): NameAsk | null {
	return useSyncExternalStore(
		(listener) => {
			listeners.add(listener);
			return () => listeners.delete(listener);
		},
		() => asked,
		() => asked,
	);
}
