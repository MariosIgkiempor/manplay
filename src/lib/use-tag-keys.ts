import { type QueryClient, useQueryClient } from "@tanstack/react-query";
import { useCallback, useSyncExternalStore } from "react";
import { type UndoEntry, useUndo } from "#/context/undo-context.ts";
import { listTags, type Tag, type TakenOff, type Track } from "#/lib/api.ts";
import { chordOf } from "#/lib/shortcuts.ts";
import {
	NO_TAG_KEYS,
	parseTagKeys,
	serializeTagKeys,
	type TagKeys,
	tagKeyAdds,
	tagOnKey,
} from "#/lib/tag-keys.ts";
import { tagLeaf } from "#/lib/tag-tree.ts";
import { isTagging } from "#/lib/tagging-session.ts";
import { inTutorialSandbox } from "#/lib/tutorial-sandbox.ts";
import { isRecording, shortcutFor } from "#/lib/use-shortcuts.ts";
import { TAG_REFRESH, tagTracksUndoable, untagTracksUndoable } from "#/lib/use-tag-tracks.ts";
import { isWaveformShown } from "#/lib/use-waveform-shown.ts";

/** Kept on this computer only, beside the other shortcuts. */
const KEY = "manplay.tag-keys";

/**
 * The tutorial's made-up tags share ids with your own, so in its sandbox tag keys start empty and
 * are kept only until the window reloads: your keys neither show there nor change.
 */
const remembered = !inTutorialSandbox();

function load(): TagKeys {
	if (!remembered) {
		return NO_TAG_KEYS;
	}
	try {
		return parseTagKeys(localStorage.getItem(KEY));
	} catch {
		return NO_TAG_KEYS;
	}
}

function save(next: TagKeys) {
	try {
		if (next.size === 0) {
			localStorage.removeItem(KEY);
		} else {
			localStorage.setItem(KEY, serializeTagKeys(next));
		}
	} catch {
		// Not remembered; the keys still work until the app closes.
	}
}

let keys = load();
const listeners = new Set<() => void>();

export function getTagKeys(): TagKeys {
	return keys;
}

export function setTagKeys(next: TagKeys) {
	if (next === keys) {
		return;
	}
	keys = next;
	if (remembered) {
		save(next);
	}
	for (const listener of listeners) {
		listener();
	}
}

const subscribe = (listener: () => void) => {
	listeners.add(listener);
	return () => listeners.delete(listener);
};

/** Every tag's key now. */
export function useTagKeys(): TagKeys {
	return useSyncExternalStore(
		subscribe,
		() => keys,
		() => NO_TAG_KEYS,
	);
}

/** The tag id a key press is the key of, or null. */
export function tagKeyOf(e: KeyboardEvent): number | null {
	const chord = isRecording() ? null : chordOf(e);
	return chord === null ? null : tagOnKey(keys, chord);
}

/**
 * The tag a key press turns on or off, or null when the key is not one or something else keeps
 * it: an app shortcut, or the grid editor's while it shows, unless songs are being tagged while
 * listening. The one rule for a tag key, wherever it is heard.
 */
export function tagKeyFor(e: KeyboardEvent): number | null {
	const tagId = tagKeyOf(e);
	if (tagId === null) {
		return null;
	}
	const deckKey = isWaveformShown() && !isTagging() && shortcutFor(e, "deck") !== null;
	return shortcutFor(e, "app") !== null || deckKey ? null : tagId;
}

/** Songs as the library has them now, so a second press sees what the first one did. */
function freshTracks(queryClient: QueryClient, ids: readonly number[]): Track[] {
	const all = queryClient.getQueryData<readonly Track[]>(["tracks"]) ?? [];
	const byId = new Map(all.map((t) => [t.id, t]));
	return ids.flatMap((id) => byId.get(id) ?? []);
}

/** Presses and paint strokes run one after another, each once the last one's songs are read again. */
let pending: Promise<void> = Promise.resolve();

/**
 * Runs a tag change once the ones before it are done (a tag key, a paint stroke), so it decides
 * from the songs as they are after them. Its failure is its own: the next change still runs.
 */
export function queueTagChange<T>(change: () => Promise<T>): Promise<T> {
	const run = pending.then(change);
	pending = run.then(
		() => undefined,
		() => undefined,
	);
	return run;
}

/** "“Song”" for one song, "3 songs" for more. */
const songsText = (tracks: readonly Track[]) =>
	tracks.length === 1 ? `“${tracks[0]?.title ?? ""}”` : `${tracks.length} songs`;

/** " (took Mid off)": the subtags a one-of tag took off as the tag went on, by their last level. */
export function takenOffText(takenOff: readonly TakenOff[]): string {
	const names = [...new Set(takenOff.map((t) => tagLeaf(t.name)))];
	return names.length === 0 ? "" : ` (took ${names.join(", ")} off)`;
}

/**
 * Turns the tag on or off for the songs as the library has them now (see `tagKeyAdds`), with an
 * undo; the note to show after, or null when there was nothing to do.
 */
async function toggleNow(
	queryClient: QueryClient,
	record: (entry: UndoEntry) => void,
	tagId: number,
	trackIds: readonly number[],
): Promise<string | null> {
	const tags = await queryClient.ensureQueryData<Tag[]>({ queryKey: ["tags"], queryFn: listTags });
	const tag = tags.find((t) => t.id === tagId);
	const tracks = freshTracks(queryClient, trackIds);
	if (!tag || tracks.length === 0) {
		return null;
	}
	const adds = tagKeyAdds(
		tracks.map((t) => t.tags),
		tag.name,
	);
	let lost = "";
	if (adds) {
		const { takenOff } = await tagTracksUndoable(tag.name, tracks, record);
		lost = takenOffText(takenOff);
	} else {
		await untagTracksUndoable(tag.name, tracks, record, { withSubtags: false });
	}
	await Promise.all(TAG_REFRESH.map((key) => queryClient.invalidateQueries({ queryKey: [key] })));
	const what = tagLeaf(tag.name);
	return adds
		? `Tagged ${songsText(tracks)} ${what}${lost}`
		: `Took ${what} off ${songsText(tracks)}`;
}

/**
 * Turns a tag on or off for songs by its key, and says so in a note (⌘Z undoes it). Songs outside
 * the library (on a drive) are left alone.
 */
export function useToggleTag() {
	const queryClient = useQueryClient();
	const { record, note } = useUndo();
	return useCallback(
		(tagId: number, trackIds: readonly number[]) => {
			queueTagChange(() => toggleNow(queryClient, record, tagId, trackIds))
				.then((text) => {
					if (text !== null) {
						note(text, { undoable: true });
					}
				})
				.catch((e: unknown) => note(`Could not tag: ${String(e)}`, { failed: true }));
		},
		[queryClient, record, note],
	);
}
