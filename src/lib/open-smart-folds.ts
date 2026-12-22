import { useSyncExternalStore } from "react";
import { z } from "zod";
import type { SmartFoldKey } from "#/lib/smart-rows.ts";
import { loadStoredValue } from "#/lib/use-stored-preference.ts";

/**
 * Which folders of smart playlists, and groups in them, are open: the sidebar and Perform's
 * highlight open and close the same ones. Kept on this device only (localStorage), like which tags
 * are open.
 */

const STORAGE_KEY = "manplay.sidebar.openSmartFolders";

let open: ReadonlySet<string> = new Set(loadStoredValue(STORAGE_KEY, z.array(z.string()), []));
const listeners = new Set<() => void>();

/** The open ones now, for what acts between two drawings of the page. */
export const openSmartFolds = (): ReadonlySet<string> => open;

export const isSmartFoldOpen = (key: SmartFoldKey): boolean => open.has(key);

export function setSmartFoldOpen(key: SmartFoldKey, opens: boolean) {
	const next = new Set(open);
	if (opens) {
		next.add(key);
	} else {
		next.delete(key);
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

export function useOpenSmartFolds(): ReadonlySet<string> {
	return useSyncExternalStore(subscribe, openSmartFolds);
}
