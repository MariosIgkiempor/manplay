import { useSyncExternalStore } from "react";
import type { Scope } from "#/lib/api.ts";
import type { TourTarget } from "#/lib/tutorial-script.ts";

/** A name a phone asks for: for a new playlist or tag, or another one for an old. */
export interface NameAsk {
	title: string;
	/** The name it has now; none for something new. */
	initial?: string;
	/** Something new that is shared or private, chosen as it is made. */
	scoped?: boolean;
	/** It can go without a name of its own, as a hot cue does. */
	mayBeBlank?: boolean;
	/** Shown faintly while the field is empty: what it is called without one. */
	placeholder?: string;
	/** A line under the title, where that does not say what the name is for. */
	about?: string;
	/** Cleans the typed name; null when it cannot be used. */
	parse: (raw: string) => string | null;
	/** Why `parse` refuses a name; by default, the slash that parts tags. */
	refusal?: string;
	/** The tutorial's name for the field, to light it up. */
	tour?: TourTarget;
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
