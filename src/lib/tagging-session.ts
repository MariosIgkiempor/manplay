import { useSyncExternalStore } from "react";
import type { Track } from "#/lib/api.ts";
import type { Cue } from "#/lib/cues.ts";
import { setPhonePlayer } from "#/lib/phone-player-open.ts";

/**
 * Tagging while listening: the songs being gone through, played in turn with the tagging strip
 * above the player. It lasts while the playing song is one of them.
 */
export interface TaggingSession {
	/** The songs' ids, in the order they play. */
	ids: readonly number[];
}

let running: TaggingSession | null = null;
const listeners = new Set<() => void>();

function set(next: TaggingSession | null) {
	running = next;
	for (const listener of listeners) {
		listener();
	}
}

/** Starts going through `tracks` from `index`; `play` is the player's. */
export function startTagging(
	play: (songs: readonly Track[], at: number) => void,
	tracks: readonly Track[],
	index = 0,
) {
	if (tracks[index] === undefined) {
		return;
	}
	set({ ids: tracks.map((t) => t.id) });
	// A phone's full player would cover the strip.
	setPhonePlayer({ open: false });
	play(tracks, index);
}

/** Whether songs are being tagged while listening; their tag keys then come before the grid editor's. */
export function isTagging(): boolean {
	return running !== null;
}

export function stopTagging() {
	set(null);
}

export function useTaggingSession(): TaggingSession | null {
	return useSyncExternalStore(
		(listener) => {
			listeners.add(listener);
			return () => listeners.delete(listener);
		},
		() => running,
		() => null,
	);
}

/** How far in a song with no hot cue starts: past the intro, where most tracks have arrived. */
export const PREVIEW_SHARE = 1 / 3;

/**
 * Where a song starts while tagging, to be heard where it says the most: its first hot cue (pad
 * A, else the next pad set), else a third of the way in. Null leaves it at the beginning (no
 * length known yet).
 */
export function previewPoint(cues: readonly Cue[], duration: number): number | null {
	if (!Number.isFinite(duration) || duration <= 0) {
		return null;
	}
	const hot = cues
		.filter((c) => c.slot !== null && c.start > 0 && c.start < duration)
		.sort((a, b) => (a.slot ?? 0) - (b.slot ?? 0))[0];
	return hot ? hot.start : duration * PREVIEW_SHARE;
}

/** Where the playing song is among the session's songs, and how many come after it. */
export function sessionProgress(
	session: TaggingSession,
	queue: readonly Track[],
	index: number,
): { at: number; total: number; left: number } | null {
	const ids = new Set(session.ids);
	const current = queue[index];
	if (current === undefined || !ids.has(current.id)) {
		return null;
	}
	const before = queue.slice(0, index).filter((t) => ids.has(t.id)).length;
	const left = queue.slice(index + 1).filter((t) => ids.has(t.id)).length;
	return { at: before + 1, total: before + 1 + left, left };
}

/** A tag on the strip, and whether the playing song has it. */
export interface StripChip<Item> {
	tag: Item;
	on: boolean;
}

/**
 * The strip's chips from the library's `tags`, whose order each part keeps: the song's `own` first,
 * so they are always in view, then the others `offered` for it.
 */
export function stripChips<Item extends { name: string }>(
	tags: readonly Item[],
	own: readonly string[],
	offered: (tag: Item) => boolean,
): StripChip<Item>[] {
	const names = new Set(own.map((name) => name.toLowerCase()));
	const has = (tag: Item) => names.has(tag.name.toLowerCase());
	return [
		...tags.filter(has).map((tag) => ({ tag, on: true })),
		...tags.filter((tag) => !has(tag) && offered(tag)).map((tag) => ({ tag, on: false })),
	];
}
