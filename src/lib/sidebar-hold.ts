import { tagWithin } from "#/lib/tag-tree.ts";

/** Whether a sidebar group's rows show, as the user left it: open, or folded away. */
export type LeftOpen = boolean;
/** Whether the page open now is one of a group's rows. */
export type HoldsOpenPage = boolean;

/**
 * Which of a sidebar group's rows show: all of them, only the open page's row (the group is
 * folded but holds the page open now), or none.
 */
export type GroupRows = "all" | "openPageOnly" | "none";

/**
 * Which rows a sidebar group shows. The row of the page open now never folds out of sight: a
 * folded group that holds that page keeps just its row until the page changes, then folds away
 * entirely. A page opened from elsewhere (search, a shortcut) shows its row in its folded group.
 */
export function groupRows(leftOpen: LeftOpen, holdsOpenPage: HoldsOpenPage): GroupRows {
	if (leftOpen) {
		return "all";
	}
	return holdsOpenPage ? "openPageOnly" : "none";
}

/** The `items` a group with `rows` draws; `isOpenPage` tells the open page's row. */
export function rowsShown<Item>(
	rows: GroupRows,
	items: readonly Item[],
	isOpenPage: (item: Item) => boolean,
): readonly Item[] {
	if (rows === "all") {
		return items;
	}
	return rows === "openPageOnly" ? items.filter(isOpenPage) : [];
}

/** Whether `node` is the tag whose page is open now (`openTag`, null when none) or holds it. */
export function onOpenTagPath(node: string, openTag: string | null): boolean {
	return openTag !== null && tagWithin(openTag, node);
}

/**
 * Which of a tag's subtags show. Inside a folded parent (`parentRows` is "openPageOnly") only the
 * open tag's path shows, whatever is left open below it; otherwise the tag folds like a group.
 */
export function subtagRows(
	parentRows: GroupRows,
	node: string,
	leftOpen: LeftOpen,
	openTag: string | null,
): GroupRows {
	const holds = holdsOpenTag(node, openTag);
	if (parentRows === "openPageOnly") {
		return holds ? "openPageOnly" : "none";
	}
	return groupRows(leftOpen, holds);
}

/** Whether `node`'s subtags hold the tag whose page is open now (`openTag`, null when none). */
export function holdsOpenTag(node: string, openTag: string | null): HoldsOpenPage {
	return onOpenTagPath(node, openTag) && openTag?.toLowerCase() !== node.toLowerCase();
}
