import type { Browse, DeckId, Playlist, SmartListing, SmartRules, Tag } from "#/lib/api.ts";
import { compareText } from "#/lib/compare-text.ts";
import { TAG_SEP } from "#/lib/tag-tree.ts";

/**
 * The performance page's browser: one highlight, in the lists (the library, playlists, smart
 * playlists, tags) or in the songs of the open list, moved the same by the controller's browse
 * knob, the arrow keys and the pointer.
 */

export type BrowsePane = "lists" | "songs";

export interface BrowseCursor {
	/** Where the highlight is. */
	pane: BrowsePane;
	/** The open list, which the highlight is on while in the lists. */
	list: number;
	/** The highlighted song of the open list. */
	song: number;
}

/** How many there are to move through, and how many rows a screenful is. */
export interface BrowseSizes {
	lists: number;
	songs: number;
	page: number;
}

export const START_CURSOR: BrowseCursor = { pane: "lists", list: 0, song: 0 };

const within = (index: number, count: number) => Math.max(0, Math.min(count - 1, index));

/**
 * The cursor moved by `steps` rows (up when negative), a screenful each with `fast`. It stops at
 * either end. In the lists, the open list follows the highlight and its songs start at the top.
 */
export function moveCursor(
	cursor: BrowseCursor,
	steps: number,
	fast: boolean,
	sizes: BrowseSizes,
): BrowseCursor {
	const by = fast ? steps * Math.max(1, sizes.page) : steps;
	if (cursor.pane === "lists") {
		const list = within(cursor.list + by, sizes.lists);
		return list === cursor.list ? cursor : { ...cursor, list, song: 0 };
	}
	const song = within(cursor.song + by, sizes.songs);
	return song === cursor.song ? cursor : { ...cursor, song };
}

/** The highlight in the other pane, kept where it was there. */
export function switchPane(cursor: BrowseCursor): BrowseCursor {
	return { ...cursor, pane: cursor.pane === "lists" ? "songs" : "lists" };
}

/** A press on a row: the highlight goes there, and a list pressed opens at its top. */
export function pressRow(cursor: BrowseCursor, pane: BrowsePane, index: number): BrowseCursor {
	if (pane === "lists") {
		return { pane, list: index, song: index === cursor.list ? cursor.song : 0 };
	}
	return { ...cursor, pane, song: index };
}

/** The cursor after the controller's knob was turned or pressed; LOAD leaves it where it is. */
export function browse(cursor: BrowseCursor, action: Browse, sizes: BrowseSizes): BrowseCursor {
	switch (action.kind) {
		case "turn":
			return moveCursor(cursor, action.steps, action.fast, sizes);
		case "press":
			return switchPane(cursor);
		case "load":
			return cursor;
	}
}

/** A list the browser offers: the whole library, a playlist, a smart playlist or a tag. */
export type BrowseList =
	| { kind: "library"; key: string; name: string }
	| { kind: "playlist"; key: string; name: string; id: number }
	| { kind: "smart"; key: string; name: string; rules: SmartRules }
	| { kind: "tag"; key: string; name: string; path: string; depth: number };

export type BrowseListKind = BrowseList["kind"];

/** Tags in their tree's order: each right under the one above it, siblings by name. */
function compareTagPaths(a: string, b: string): number {
	const left = a.split(TAG_SEP);
	const right = b.split(TAG_SEP);
	for (let at = 0; at < Math.min(left.length, right.length); at += 1) {
		const order = compareText(left[at] ?? "", right[at] ?? "");
		if (order !== 0) {
			return order;
		}
	}
	return left.length - right.length;
}

/**
 * The browser's lists in the sidebar's groups: the library, then the playlists, smart playlists
 * and tags; hidden ones left out, tags in their tree's order, each under the one above it.
 */
export function browseLists(
	playlists: readonly Pick<Playlist, "id" | "name" | "hidden">[],
	smart: readonly Pick<SmartListing, "id" | "name" | "rules" | "hidden">[],
	tags: readonly Pick<Tag, "name" | "hidden">[],
): BrowseList[] {
	// A tag's parents are rows too, though only the tags below them were made.
	const tagPaths = [
		...new Set(
			tags
				.filter((tag) => !tag.hidden)
				.flatMap((tag) =>
					tag.name.split(TAG_SEP).map((_, depth, parts) => parts.slice(0, depth + 1).join(TAG_SEP)),
				),
		),
	].sort(compareTagPaths);
	return [
		{ kind: "library", key: "library", name: "Library" },
		...playlists
			.filter((playlist) => !playlist.hidden)
			.map(
				(playlist): BrowseList => ({
					kind: "playlist",
					key: `playlist:${playlist.id}`,
					name: playlist.name,
					id: playlist.id,
				}),
			),
		...smart
			.filter((list) => !list.hidden)
			.map(
				(list): BrowseList => ({
					kind: "smart",
					key: `smart:${list.id}`,
					name: list.name,
					rules: list.rules,
				}),
			),
		...tagPaths.map((path): BrowseList => {
			const parts = path.split(TAG_SEP);
			return {
				kind: "tag",
				key: `tag:${path}`,
				name: parts.at(-1) ?? path,
				path,
				depth: parts.length - 1,
			};
		}),
	];
}

/** What a key does in the browser. */
export type BrowseKey =
	| { kind: "move"; steps: number; fast: boolean }
	| { kind: "pane"; pane: BrowsePane }
	/** Enter: into the songs from the lists; in the songs, onto whichever deck takes it. */
	| { kind: "enter" }
	| { kind: "load"; deck: DeckId };

const BROWSE_KEYS: Readonly<Record<string, BrowseKey>> = {
	ArrowDown: { kind: "move", steps: 1, fast: false },
	ArrowUp: { kind: "move", steps: -1, fast: false },
	PageDown: { kind: "move", steps: 1, fast: true },
	PageUp: { kind: "move", steps: -1, fast: true },
	ArrowRight: { kind: "pane", pane: "songs" },
	ArrowLeft: { kind: "pane", pane: "lists" },
	Tab: { kind: "pane", pane: "songs" },
	Enter: { kind: "enter" },
	"1": { kind: "load", deck: "one" },
	"2": { kind: "load", deck: "two" },
};

/** What a key press means in the browser, or null for one it leaves to the app. */
export function browseKey(e: {
	key: string;
	shiftKey: boolean;
	metaKey: boolean;
	ctrlKey: boolean;
	altKey: boolean;
}): BrowseKey | null {
	if (e.metaKey || e.ctrlKey || e.altKey) {
		return null;
	}
	if (e.key === "Tab" && e.shiftKey) {
		return { kind: "pane", pane: "lists" };
	}
	return BROWSE_KEYS[e.key] ?? null;
}

/** The song LOAD and the keys 1 and 2 take: the highlighted one, while the highlight is on the songs. */
export function highlightedSong<T>(cursor: BrowseCursor, songs: readonly T[]): T | undefined {
	return cursor.pane === "songs" ? songs[cursor.song] : undefined;
}

/** The cursor after a browser key; the very same cursor for a key that does not move it. */
export function keyedCursor(
	cursor: BrowseCursor,
	key: BrowseKey,
	sizes: BrowseSizes,
): BrowseCursor {
	switch (key.kind) {
		case "move":
			return moveCursor(cursor, key.steps, key.fast, sizes);
		case "pane":
			return key.pane === cursor.pane ? cursor : switchPane(cursor);
		case "enter":
			return cursor.pane === "lists" ? switchPane(cursor) : cursor;
		case "load":
			return cursor;
	}
}
