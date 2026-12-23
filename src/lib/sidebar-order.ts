import { useSyncExternalStore } from "react";
import { z } from "zod";
import { type Playlist, type Tag, type TagOrder, tagOrderSchema } from "#/lib/api.ts";
import { compareText } from "#/lib/compare-text.ts";
import { buildTagTree, type TagNode } from "#/lib/tag-tree.ts";

/**
 * The order the user dragged the sidebar's items into: its groups, playlists, and each tag's
 * subtags. It is kept on this device only (localStorage), like which groups are folded; the smart
 * playlists' order is the library's, but for those of a "Group by" folder, which follow the tags
 * (`useTagOrder`). Items with no place yet (new ones, or all of them before anything was dragged)
 * follow the placed ones in their usual order.
 */

/** Names an item within its list: a playlist's id, a group's name, a tag's full name lowercased. */
export type OrderKey = string;

/** The sidebar's groups that can be moved above or below each other. */
export type SidebarGroup = "playlists" | "smart" | "tags";
export const SIDEBAR_GROUPS: readonly SidebarGroup[] = ["playlists", "smart", "tags"];

/** A tag's subtags, by the parent's full name lowercased; `""` is the top level. */
export type TagParentKey = string;

/** One list whose order is kept. */
export type OrderList =
	| { kind: "groups" }
	| { kind: "playlists" }
	| { kind: "tags"; parent: TagParentKey };

/** Where a list's order is filed in the stored record. */
export type OrderListId = string;

export function orderListId(list: OrderList): OrderListId {
	return list.kind === "tags" ? `tags:${list.parent}` : list.kind;
}

export const sameOrderList = (a: OrderList, b: OrderList) => orderListId(a) === orderListId(b);

/** A playlist's key in the playlists' order. */
export const playlistOrderKey = (playlist: Playlist): OrderKey => String(playlist.id);

/** A tag's key in its siblings' order: its full name lowercased. */
export const tagOrderKey = (node: TagNode): OrderKey => node.name.toLowerCase();

/** Which side of an item something is put. */
export type Side = "before" | "after";

/** Every list's order: what localStorage holds. */
export type StoredOrders = Readonly<Record<OrderListId, readonly OrderKey[]>>;

export const storedOrdersSchema = z.record(z.string(), z.array(z.string()));

const STORAGE_KEY = "manplay.sidebar.order";

/** `raw` as stored orders; anything unreadable counts as nothing stored. */
export function parseStoredOrders(raw: string | null): StoredOrders {
	if (raw === null) {
		return {};
	}
	try {
		const parsed = storedOrdersSchema.safeParse(JSON.parse(raw));
		return parsed.success ? parsed.data : {};
	} catch {
		return {};
	}
}

/**
 * `items` in `order`: the ones it places first, in its order, then the rest in the order they
 * came. Keys in `order` with no item (a deleted playlist) are skipped.
 */
export function orderItems<Item>(
	items: readonly Item[],
	keyOf: (item: Item) => OrderKey,
	order: readonly OrderKey[] | undefined,
): Item[] {
	if (order === undefined || order.length === 0) {
		return [...items];
	}
	const place = new Map(order.map((key, index) => [key, index]));
	const placed = items.filter((item) => place.has(keyOf(item)));
	placed.sort((a, b) => (place.get(keyOf(a)) ?? 0) - (place.get(keyOf(b)) ?? 0));
	return [...placed, ...items.filter((item) => !place.has(keyOf(item)))];
}

/** `playlists` in the order the sidebar shows them. */
export function orderPlaylists(orders: StoredOrders, playlists: readonly Playlist[]): Playlist[] {
	return orderItems(playlists, playlistOrderKey, orders[orderListId({ kind: "playlists" })]);
}

/** `nodes`, the subtags of the tag keyed `parent` (`""`: the top level), as the sidebar shows them. */
function orderTagLevel(
	orders: StoredOrders,
	nodes: readonly TagNode[],
	parent: TagParentKey,
): TagNode[] {
	const byName = [...nodes].sort((a, b) => compareText(a.label, b.label));
	return orderItems(byName, tagOrderKey, orders[orderListId({ kind: "tags", parent })]);
}

/** Where each tag comes in the sidebar, by its full name lowercased, the first one first. */
export type TagPlaces = ReadonlyMap<OrderKey, number>;

/**
 * The place of every tag and of the levels above them, as the sidebar's tree shows them unfolded:
 * a parent before what is under it.
 */
export function tagPlaces(tags: readonly Tag[], orders: StoredOrders): TagPlaces {
	const places = new Map<OrderKey, number>();
	const walk = (nodes: readonly TagNode[], parent: TagParentKey) => {
		for (const node of orderTagLevel(orders, nodes, parent)) {
			const key = tagOrderKey(node);
			places.set(key, places.size);
			walk(node.children, key);
		}
	};
	walk(buildTagTree(tags), "");
	return places;
}

/** The tags in the order of their places, as the backend takes it. */
export const tagOrderOf = (places: TagPlaces): TagOrder => tagOrderSchema.parse([...places.keys()]);

/** `items` in the order of the tags they name; those naming none of the library's go last, as they came. */
export function inTagOrder<Item>(
	items: readonly Item[],
	nameOf: (item: Item) => string,
	places: TagPlaces,
): Item[] {
	const placeOf = (item: Item) => places.get(nameOf(item).toLowerCase()) ?? places.size;
	return [...items].sort((a, b) => placeOf(a) - placeOf(b));
}

/**
 * `shown` (the keys as the list shows them now) with `moved` put on `side` of `target`. `moved`
 * may be new to the list (a tag moved under another parent). Unchanged when `target` is missing
 * or is `moved` itself.
 */
export function placeKey(
	shown: readonly OrderKey[],
	moved: OrderKey,
	target: OrderKey,
	side: Side,
): OrderKey[] {
	if (moved === target || !shown.includes(target)) {
		return [...shown];
	}
	const rest = shown.filter((key) => key !== moved);
	const at = rest.indexOf(target) + (side === "after" ? 1 : 0);
	return [...rest.slice(0, at), moved, ...rest.slice(at)];
}

/** Where a moved item goes in a list: on `side` of `target`. */
export interface Placement {
	list: OrderListId;
	target: OrderKey;
	side: Side;
}

/**
 * `items` as a list shows them while one of them is dragged: `moved` already where `placement`
 * puts it, when that is in this `list`. The others slide aside to make room.
 */
export function previewOrder<Item>(
	items: readonly Item[],
	keyOf: (item: Item) => OrderKey,
	list: OrderListId,
	moved: OrderKey | null,
	placement: Placement | undefined,
): readonly Item[] {
	if (moved === null || placement === undefined || placement.list !== list) {
		return items;
	}
	const byKey = new Map(items.map((item) => [keyOf(item), item]));
	if (!byKey.has(moved)) {
		return items;
	}
	return placeKey(items.map(keyOf), moved, placement.target, placement.side).flatMap(
		(key) => byKey.get(key) ?? [],
	);
}

/**
 * Whether putting `moved` on `side` of `target` moves it the way the pointer went to reach
 * `target` in `shown` (the list as drawn now): past a later item's middle, or before an earlier
 * item's. A drop on the near half of a neighbour holds instead, so after a swap the pointer, now
 * on that neighbour's other half, does not swap them straight back when the two differ in size.
 */
export function movesToward(
	shown: readonly OrderKey[],
	moved: OrderKey,
	target: OrderKey,
	side: Side,
): boolean {
	const from = shown.indexOf(moved);
	const at = shown.indexOf(target);
	if (from < 0 || at < 0) {
		return true;
	}
	const next = placeKey(shown, moved, target, side).indexOf(moved);
	return at > from ? next > from : next < from;
}

/** `shown` with `moved` last: something dropped on a list's heading. */
export function placeLast(shown: readonly OrderKey[], moved: OrderKey): OrderKey[] {
	return [...shown.filter((key) => key !== moved), moved];
}

let cache: StoredOrders | null = null;
const listeners = new Set<() => void>();

function read(): StoredOrders {
	if (cache === null) {
		try {
			cache = parseStoredOrders(localStorage.getItem(STORAGE_KEY));
		} catch {
			cache = {};
		}
	}
	return cache;
}

/** Keeps `keys` as the order of `list`. */
export function saveOrder(list: OrderList, keys: readonly OrderKey[]) {
	cache = { ...read(), [orderListId(list)]: [...keys] };
	try {
		localStorage.setItem(STORAGE_KEY, JSON.stringify(cache));
	} catch {
		// The order is a convenience: it still holds until the app is next opened.
	}
	for (const listener of listeners) {
		listener();
	}
}

function subscribe(listener: () => void) {
	listeners.add(listener);
	return () => listeners.delete(listener);
}

/** Every list's kept order, read again whenever one is saved. */
export function useStoredOrders(): StoredOrders {
	return useSyncExternalStore(subscribe, read);
}

/** The order kept for `list`, read again whenever any order is saved. */
export function useStoredOrder(list: OrderList): readonly OrderKey[] | undefined {
	return useSyncExternalStore(subscribe, () => read()[orderListId(list)]);
}
