import { z } from "zod";
import type {
	Browse,
	DeckId,
	Playlist,
	SmartComputedNode,
	SmartListing,
	SmartRules,
	Tag,
} from "#/lib/api.ts";
import { type Motion, TRAVEL_MOTION } from "#/lib/motion.ts";
import {
	type OrderList,
	orderItems,
	orderListId,
	SIDEBAR_GROUPS,
	type SidebarGroup,
	type StoredOrders,
} from "#/lib/sidebar-order.ts";
import { computedNameParts, nameText } from "#/lib/smart-name.ts";
import {
	computedRowKey,
	rulesWithin,
	type SmartFoldKey,
	type SmartListKey,
	type SmartRow,
	type SmartRowNode,
	shownRows,
	smartFoldKey,
	smartRows,
} from "#/lib/smart-rows.ts";
import { flattenTagTree, type TagReach } from "#/lib/tag-tree.ts";

/**
 * The performance page's browser: one highlight, in the lists (the library, playlists, smart
 * playlists, their folders and tags, shown by the sidebar) or in the songs of the open list, moved the same by
 * the controller's browse knob, the arrow keys and the pointer.
 */

export type BrowsePane = "lists" | "songs";

/**
 * How the highlight glides to the row it moved to, in the songs and in the sidebar: as the app's
 * rows travel, quicker. Only a move on its own glides; in a run of moves quicker than this, the
 * highlight is on each row at once, so it never trails the row it names.
 */
export const BROWSE_GLIDE: Motion = { ...TRAVEL_MOTION, duration: 150 };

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

/** A press on a song: the highlight goes there. */
export function pressSong(cursor: BrowseCursor, song: number): BrowseCursor {
	return { ...cursor, pane: "songs", song };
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

/** A list Perform shows besides the whole library, as its address names it: `/perform?list=…`. */
export type OpenListKey =
	| `playlist:${number}`
	| SmartListKey
	/** A folder of smart playlists, or a group in one: the songs of every playlist in it. */
	| SmartFoldKey
	| `tag:${string}`;
/** Any list Perform shows; the whole library has no `list` in the address. */
export type ListKey = "library" | OpenListKey;

const openListKeySchema = z.union([
	z.templateLiteral(["playlist:", z.int()]),
	z.templateLiteral(["smart:", z.int()]),
	z.templateLiteral(["computed:", z.string().min(1)]),
	z.templateLiteral(["folder:", z.string().min(1)]),
	z.templateLiteral(["group:", z.string().min(1)]),
	z.templateLiteral(["tag:", z.string().min(1)]),
]);

/** Perform's address. A `list` that names no list is dropped, which shows the whole library. */
export const performSearchSchema = z.object({
	list: openListKeySchema.optional().catch(undefined),
});
export type PerformSearch = z.infer<typeof performSearchSchema>;

/** The address of Perform showing `key`. */
export const performSearch = (key: ListKey): PerformSearch =>
	key === "library" ? {} : { list: key };

/** The full name of the tag `key` names, or null for a list that is not a tag. */
export function tagOfKey(key: ListKey): string | null {
	return key.startsWith("tag:") ? key.slice("tag:".length) : null;
}

/** A playlist a "Group by" folder works out, named by all its tags. */
interface ComputedList {
	name: string;
	key: SmartListKey;
	rules: SmartRules;
}

/**
 * A list Perform shows: the whole library, a playlist, a smart playlist, a folder of them or a tag.
 * `within` are the folders of smart playlists it is in, which show it while they are open; `fold`
 * is what it is itself in the `within` of the lists under it, `null` when it holds none.
 */
export type BrowseList = { name: string; within: readonly SmartFoldKey[] } & (
	| { kind: "library"; key: "library"; fold: null }
	| { kind: "playlist"; key: `playlist:${number}`; fold: null; id: number }
	/** One of the user's own, or one a "Group by" folder works out. */
	| { kind: "smart"; key: SmartListKey; fold: null; rules: SmartRules }
	/** A tag with subtags in a "Group by" folder: one of its two playlists, and its subtags under it. */
	| {
			kind: "smartTag";
			key: SmartListKey;
			fold: SmartFoldKey;
			rules: SmartRules;
			reach: TagReach;
			playlists: Record<TagReach, ComputedList>;
	  }
	/** `rules` pick the songs of the playlists in it, as they are listed (`rulesWithin`). */
	| { kind: "folder"; key: SmartFoldKey; fold: SmartFoldKey; rules: readonly SmartRules[] }
	| { kind: "tag"; key: `tag:${string}`; fold: null; path: string }
);

export type BrowseListKind = BrowseList["kind"];

const computedList = ({ key, rules }: SmartComputedNode): ComputedList => ({
	key: computedRowKey(key),
	name: nameText(computedNameParts(rules)),
	rules,
});

/** The smart playlists and the folders they are in, as `tree` holds them. */
function smartLists(
	smart: readonly Pick<SmartListing, "id" | "name" | "rules">[],
	tree: readonly SmartRowNode[],
): BrowseList[] {
	const byId = new Map(smart.map((list) => [list.id, list]));
	const listOf = ({ node, within: folders }: SmartRow): BrowseList | undefined => {
		switch (node.type) {
			case "folder":
			case "group": {
				const rules = rulesWithin(node, (id) => byId.get(id)?.rules);
				const key = smartFoldKey(node);
				return { kind: "folder", key, fold: key, name: node.name, rules, within: folders };
			}
			case "tag": {
				const playlists = {
					withSubtags: computedList(node.playlists.withSubtags),
					tagOnly: computedList(node.playlists.tagOnly),
				};
				return {
					kind: "smartTag",
					...playlists.withSubtags,
					reach: "withSubtags",
					playlists,
					fold: smartFoldKey(node),
					within: folders,
				};
			}
			case "computed":
				return { kind: "smart", ...computedList(node), fold: null, within: folders };
			case "list": {
				const list = byId.get(node.id);
				return (
					list && {
						kind: "smart",
						key: `smart:${list.id}`,
						name: list.name,
						rules: list.rules,
						fold: null,
						within: folders,
					}
				);
			}
		}
	};
	return smartRows(tree).flatMap((row) => listOf(row) ?? []);
}

/** What the lists are read from. */
export interface BrowseSources {
	playlists: readonly Pick<Playlist, "id" | "name" | "hidden">[];
	smart: readonly Pick<SmartListing, "id" | "name" | "rules">[];
	/** Where the smart playlists are; the hidden ones are not in it. */
	smartTree: readonly SmartRowNode[];
	/** In the sidebar's order (`useLibraryTags`). */
	tags: readonly Tag[];
}

/**
 * The lists in the order the sidebar shows them, which the browse knob walks: the library, then
 * the playlists, smart playlists in their folders, and tags, in the order the user dragged the
 * groups and their rows into (`orders`), tags as a tree with each under its parent. Hidden ones
 * are left out. What a closed folder holds is in it too: `shownRows` leaves it out.
 */
export function browseLists(
	{ playlists, smart, smartTree, tags }: BrowseSources,
	orders: StoredOrders,
): BrowseList[] {
	const stored = (list: OrderList) => orders[orderListId(list)];
	const groups: Record<SidebarGroup, () => BrowseList[]> = {
		playlists: () =>
			orderItems(
				playlists.filter((playlist) => !playlist.hidden),
				(playlist) => String(playlist.id),
				stored({ kind: "playlists" }),
			).map((playlist) => ({
				kind: "playlist",
				key: `playlist:${playlist.id}`,
				name: playlist.name,
				fold: null,
				within: [],
				id: playlist.id,
			})),
		smart: () => smartLists(smart, smartTree),
		tags: () =>
			flattenTagTree(tags.filter((tag) => !tag.hidden)).map(({ node }) => ({
				kind: "tag",
				key: `tag:${node.name}`,
				name: node.label,
				fold: null,
				within: [],
				path: node.name,
			})),
	};
	return [
		{ kind: "library", key: "library", name: "Library", fold: null, within: [] },
		...orderItems(SIDEBAR_GROUPS, (group) => group, stored({ kind: "groups" })).flatMap((group) =>
			groups[group](),
		),
	];
}

/** `list` as the playlist the address names (`open`), when that is its tag without the subtags. */
function asOpened(list: BrowseList, open: ListKey): BrowseList {
	return list.kind === "smartTag" && list.playlists.tagOnly.key === open
		? { ...list, ...list.playlists.tagOnly, reach: "tagOnly" }
		: list;
}

/** The lists of `all` that show: those whose folders are all in `openFolds`, and the `open` one. */
export function shownLists(
	all: readonly BrowseList[],
	openFolds: ReadonlySet<string>,
	open: ListKey,
): BrowseList[] {
	const lists = all.map((list) => asOpened(list, open));
	return shownRows(lists, "all", openFolds, open);
}

/** The songs of several lists as one: each list's in turn, a song in more than one of them once. */
export function songsOnce<Song>(lists: readonly (readonly Song[])[]): Song[] {
	return [...new Set(lists.flat())];
}

/**
 * What the page keeps of the cursor, by the open list's key rather than its place among the
 * lists, so a list added or removed elsewhere does not move it.
 */
export interface BrowseHold {
	pane: BrowsePane;
	song: number;
	/**
	 * The open list. Perform's address follows it; a list picked in the sidebar comes back from
	 * the address (`followAddress`).
	 */
	list: ListKey;
}

/** The highlight starts on the lists, so LOAD takes nothing until a song is highlighted. */
export const START_HOLD: BrowseHold = { pane: "lists", song: 0, list: "library" };

/** The cursor `hold` names among `lists`; the library, at its top, when its list is gone. */
export function cursorFor(hold: BrowseHold, lists: readonly BrowseList[]): BrowseCursor {
	const list = lists.findIndex((shown) => shown.key === hold.list);
	return list === -1
		? { pane: hold.pane, list: 0, song: 0 }
		: { pane: hold.pane, list, song: hold.song };
}

/** What the page keeps of `cursor`. */
export function holdOf(cursor: BrowseCursor, lists: readonly BrowseList[]): BrowseHold {
	return { pane: cursor.pane, song: cursor.song, list: lists[cursor.list]?.key ?? "library" };
}

/** Moves the cursor among `lists` lists. */
export type BrowseStep = (cursor: BrowseCursor, lists: number) => BrowseCursor;

/**
 * `hold` after `step` moves its cursor, or the very same hold when it does not move. Each turn of
 * the knob steps from the last one's result, however many arrive before the page is drawn again.
 */
export function stepHold(
	hold: BrowseHold,
	lists: readonly BrowseList[],
	step: BrowseStep,
): BrowseHold {
	const cursor = cursorFor(hold, lists);
	const next = step(cursor, lists.length);
	return next === cursor ? hold : holdOf(next, lists);
}

/** The page's hold, and the lists it asked the address for that the address has not shown yet. */
export interface AddressFollow {
	hold: BrowseHold;
	asked: readonly ListKey[];
}

/**
 * The page once the address names `open`. The address arrives after the page asked for it, and
 * may skip some asked on the way: one the page asked for changes nothing, as the hold has moved
 * on since. Any other came from outside (a sidebar row, Back): its list opens at the top.
 */
export function followAddress({ hold, asked }: AddressFollow, open: ListKey): AddressFollow {
	const mine = asked.indexOf(open);
	if (mine !== -1) {
		return { hold, asked: asked.slice(mine + 1) };
	}
	return { hold: open === hold.list ? hold : { ...hold, list: open, song: 0 }, asked: [] };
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

/**
 * The song LOAD and the keys 1 and 2 take: the highlighted one, while the highlight is on the
 * songs. On a folder (`list`) it is the one marked among its songs, as a press there opens the
 * folder instead of going to them.
 */
export function highlightedSong<T>(
	cursor: BrowseCursor,
	list: Pick<BrowseList, "kind"> | undefined,
	songs: readonly T[],
): T | undefined {
	return cursor.pane === "songs" || list?.kind === "folder" ? songs[cursor.song] : undefined;
}

/**
 * Whether the folder or tag the highlight is on is open after `action`, or `null` when `action`
 * moves the highlight instead. Right opens it, then goes to its songs; Left closes it. A press and
 * Enter open or close a folder. A tag is a playlist too, so on it they do as Right does: the knob
 * alone reaches both its subtags and its songs.
 */
export function foldedBy(
	action: Browse | BrowseKey,
	pane: BrowsePane,
	list: Pick<BrowseList, "kind"> | undefined,
	isOpen: boolean,
): boolean | null {
	if (pane !== "lists" || (list?.kind !== "folder" && list?.kind !== "smartTag")) {
		return null;
	}
	const unless = (opens: boolean) => (opens === isOpen ? null : opens);
	switch (action.kind) {
		case "press":
		case "enter":
			return list.kind === "folder" ? !isOpen : unless(true);
		case "pane":
			return unless(action.pane === "songs");
		case "turn":
		case "move":
		case "load":
			return null;
	}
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
