import { useCallback, useSyncExternalStore } from "react";
import type { TagReach } from "#/lib/tag-tree.ts";

/**
 * Whether a tag's page (and its panel from the Metadata screen) lists the songs of its subtags.
 * Kept per tag on this device only (localStorage), like the sidebar's order; a tag nobody
 * changed includes them.
 */

const STORAGE_PREFIX = "manplay.tag-page.tag-only.";

const storageKey = (tag: string) => `${STORAGE_PREFIX}${tag.toLowerCase()}`;

/** Used when localStorage cannot be reached, so the choice still holds until the app closes. */
const unsaved = new Map<string, TagReach>();
const listeners = new Set<() => void>();

export function storedTagPageReach(tag: string): TagReach {
	const key = storageKey(tag);
	try {
		return localStorage.getItem(key) === "1" ? "tagOnly" : "withSubtags";
	} catch {
		return unsaved.get(key) ?? "withSubtags";
	}
}

export function storeTagPageReach(tag: string, reach: TagReach): void {
	const key = storageKey(tag);
	try {
		if (reach === "tagOnly") {
			localStorage.setItem(key, "1");
		} else {
			localStorage.removeItem(key);
		}
	} catch {
		unsaved.set(key, reach);
	}
	for (const listener of listeners) {
		listener();
	}
}

function subscribe(listener: () => void): () => void {
	listeners.add(listener);
	return () => listeners.delete(listener);
}

/** The tag's remembered reach and the means to change it. */
export function useTagPageReach(tag: string): [TagReach, (reach: TagReach) => void] {
	const reach = useSyncExternalStore(subscribe, () => storedTagPageReach(tag));
	const set = useCallback((next: TagReach) => storeTagPageReach(tag, next), [tag]);
	return [reach, set];
}
