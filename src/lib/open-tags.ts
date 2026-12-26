import { useSyncExternalStore } from "react";
import { z } from "zod";
import { loadStoredValue } from "#/lib/use-stored-preference.ts";

/**
 * Which tags show their subtags in a phone's list of tags, by their lower-cased paths. Kept on this
 * device only (localStorage), under the name the sidebar keeps its own open tags by.
 */

const STORAGE_KEY = "manplay.sidebar.openTags";

let open: ReadonlySet<string> = new Set(loadStoredValue(STORAGE_KEY, z.array(z.string()), []));
const listeners = new Set<() => void>();

const openTags = (): ReadonlySet<string> => open;

/** Names a tag among the open ones. */
export const openTagKey = (name: string): string => name.toLowerCase();

export function setTagOpen(name: string, opens: boolean) {
	const next = new Set(open);
	if (opens) {
		next.add(openTagKey(name));
	} else {
		next.delete(openTagKey(name));
	}
	open = next;
	try {
		localStorage.setItem(STORAGE_KEY, JSON.stringify([...next]));
	} catch {
		// Not remembered; they stay as they are until the app closes.
	}
	for (const listener of listeners) {
		listener();
	}
}

function subscribe(listener: () => void) {
	listeners.add(listener);
	return () => listeners.delete(listener);
}

export function useOpenTags(): ReadonlySet<string> {
	return useSyncExternalStore(subscribe, openTags);
}
