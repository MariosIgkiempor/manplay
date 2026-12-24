import { useQuery } from "@tanstack/react-query";
import { useCallback } from "react";
import { listTags, TAGS_BY_NAME, type Tag, type TagIcon, type TagOrder } from "#/lib/api.ts";
import {
	inTagOrder,
	type StoredOrders,
	type TagPlaces,
	tagOrderOf,
	tagPlaces,
	useStoredOrders,
} from "#/lib/sidebar-order.ts";
import { iconsByTag } from "#/lib/tag-icons.ts";

/**
 * The library's tags, always in the order the sidebar shows them. Nothing else reads the list of
 * tags for a component (`library-tags-only.test.ts`), so no list of tags has an order of its own.
 */

const TAGS_QUERY = { queryKey: ["tags"], queryFn: listTags } as const;

interface OrderedTags {
	tags: Tag[];
	places: TagPlaces;
	order: TagOrder;
}

/** Shared by everything that shows tags: a page of songs asks for the order once per row. */
let latest: { from: Tag[]; orders: StoredOrders; ordered: OrderedTags } | null = null;

function orderedTags(from: Tag[], orders: StoredOrders): OrderedTags {
	if (latest?.from !== from || latest.orders !== orders) {
		const places = tagPlaces(from, orders);
		latest = {
			from,
			orders,
			ordered: {
				tags: inTagOrder(from, (tag) => tag.name, places),
				places,
				order: tagOrderOf(places),
			},
		};
	}
	return latest.ordered;
}

/** The library's tags, read from the backend, in the sidebar's order. */
export function useLibraryTags() {
	const orders = useStoredOrders();
	return useQuery({
		...TAGS_QUERY,
		select: useCallback((tags: Tag[]) => orderedTags(tags, orders).tags, [orders]),
	});
}

/**
 * For what a page draws many of, a tag or a song's row: drawn, it takes the tags as they were last
 * read. The command palette always has them open, so a change to them is read at once anyway.
 */
const TAGS_AS_READ = { ...TAGS_QUERY, refetchOnMount: false } as const;

const NO_PLACES: TagPlaces = new Map();

/** The sidebar's order of the tags, to send to the backend; null until the tags are read. */
export function useTagOrder(): TagOrder | null {
	const orders = useStoredOrders();
	const order = useQuery({
		...TAGS_QUERY,
		select: useCallback((tags: Tag[]) => orderedTags(tags, orders).order, [orders]),
	});
	return order.isPending ? null : (order.data ?? TAGS_BY_NAME);
}

/** Puts things named after tags (a song's tags, choices about tags) in the sidebar's order. */
export function useInTagOrder(): <Item>(
	items: readonly Item[],
	nameOf: (item: Item) => string,
) => Item[] {
	const orders = useStoredOrders();
	const places =
		useQuery({
			...TAGS_AS_READ,
			select: useCallback((tags: Tag[]) => orderedTags(tags, orders).places, [orders]),
		}).data ?? NO_PLACES;
	return useCallback((items, nameOf) => inTagOrder(items, nameOf, places), [places]);
}

const NO_ICONS: ReadonlyMap<string, TagIcon> = new Map();

/** Shared by every tag shown, as `latest` is. */
let latestIcons: { from: Tag[]; icons: ReadonlyMap<string, TagIcon> } | null = null;

function selectIcons(from: Tag[]): ReadonlyMap<string, TagIcon> {
	if (latestIcons?.from !== from) {
		latestIcons = { from, icons: iconsByTag(from) };
	}
	return latestIcons.icons;
}

/** The icon each tag shows in place of its name, by lower-case path. */
export function useTagIcons(): ReadonlyMap<string, TagIcon> {
	return useQuery({ ...TAGS_AS_READ, select: selectIcons }).data ?? NO_ICONS;
}
