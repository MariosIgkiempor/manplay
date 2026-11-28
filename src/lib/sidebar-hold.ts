import { tagWithin } from "#/lib/tag-tree.ts";

/** Whether a sidebar group's rows show, as the user left it: open, or folded away. */
export type LeftOpen = boolean;
/** Whether the page open now is one of a group's rows. */
export type HoldsOpenPage = boolean;

/**
 * Whether a sidebar group shows its rows. The row of the page open now never folds out of sight:
 * a group folded while it holds that page stays open until the page changes, then folds as the
 * user left it; a page opened from elsewhere (search, a shortcut) opens its folded group while
 * it is open.
 */
export function groupShown(leftOpen: LeftOpen, holdsOpenPage: HoldsOpenPage): boolean {
	return leftOpen || holdsOpenPage;
}

/** Whether `node`'s subtags hold the tag whose page is open now (`openTag`, null when none). */
export function holdsOpenTag(node: string, openTag: string | null): HoldsOpenPage {
	return (
		openTag !== null && openTag.toLowerCase() !== node.toLowerCase() && tagWithin(openTag, node)
	);
}
