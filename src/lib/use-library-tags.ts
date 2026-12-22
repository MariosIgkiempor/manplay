import { useQuery } from "@tanstack/react-query";
import { useCallback } from "react";
import { listTags, type Tag, type TagIcon } from "#/lib/api.ts";
import {
	inTagOrder,
	type StoredOrders,
	type TagPlaces,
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
}

/** Shared by everything that shows tags: a page of songs asks for the order once per row. */
let latest: { from: Tag[]; orders: StoredOrders; ordered: OrderedTags } | null = null;

function orderedTags(from: Tag[], orders: StoredOrders): OrderedTags {
	if (latest?.from !== from || latest.orders !== orders) {
		const places = tagPlaces(from, orders);
		latest = {
			from,
			orders,
			ordered: { tags: inTagOrder(from, (tag) => tag.name, places), places },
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

const NO_PLACES: TagPlaces = new Map();

/** Puts things named after tags (a song's tags, choices about tags) in the sidebar's order. */
export function useInTagOrder(): <Item>(
	items: readonly Item[],
	nameOf: (item: Item) => string,
) => Item[] {
	const orders = useStoredOrders();
	const places =
		useQuery({
			...TAGS_QUERY,
			select: useCallback((tags: Tag[]) => orderedTags(tags, orders).places, [orders]),
		}).data ?? NO_PLACES;
	return useCallback((items, nameOf) => inTagOrder(items, nameOf, places), [places]);
}

const NO_ICONS: ReadonlyMap<string, TagIcon> = new Map();
const selectIcons = (tags: Tag[]) => iconsByTag(tags);

/** The icon each tag shows in place of its name, by lower-case path. */
export function useTagIcons(): ReadonlyMap<string, TagIcon> {
	return useQuery({ ...TAGS_QUERY, select: selectIcons }).data ?? NO_ICONS;
}
