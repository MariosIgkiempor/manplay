import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";

/**
 * Items shown at first, and added each time the end of the list comes near: about five screens of
 * song rows, so a list opens without drawing thousands of rows out of sight.
 */
export const PAGE_SIZE = 60;
/**
 * The same for a grid of covers: each tile costs far more to draw than a list row, so a page is
 * about two screens of them, and the page opens without drawing hundreds out of sight.
 */
export const GRID_PAGE_SIZE = 48;

/**
 * How many items each long list had drawn, by its sequence, where screens are left and come back
 * to (a phone's): the list then opens as deep as it was, so there is a row to scroll back to.
 * Null elsewhere.
 */
export const DrawnRowsContext = createContext<Map<string, number> | null>(null);

/** The first `limit` items, and whether more are left: one page of a progressively shown list. */
export function firstPage<T>(items: readonly T[], limit: number): { shown: T[]; more: boolean } {
	return { shown: items.slice(0, limit), more: items.length > limit };
}

/**
 * Shows a long list a page at a time: the first page at once, the next as the end comes into
 * view (see `LoadMore`). Starts over when `keyOf` gives a different sequence, e.g. a new search
 * or sort, but not when the same items arrive in a new array.
 */
export function useProgressive<T>(
	items: readonly T[],
	keyOf: (item: T) => string | number,
	pageSize = PAGE_SIZE,
) {
	const drawnRows = useContext(DrawnRowsContext);
	const identity = items.map(keyOf).join("\u0000");
	const [limit, setLimit] = useState(() => drawnRows?.get(identity) ?? pageSize);
	const countedFor = useRef(identity);
	useEffect(() => {
		if (countedFor.current !== identity) {
			countedFor.current = identity;
			setLimit(pageSize);
		} else if (limit > pageSize) {
			drawnRows?.set(identity, limit);
		} else {
			drawnRows?.delete(identity);
		}
	}, [identity, pageSize, limit, drawnRows]);
	const { shown, more } = firstPage(items, limit);
	const loadMore = useCallback(() => setLimit((n) => n + pageSize), [pageSize]);
	/** Draws whole pages until item `index` is among them. */
	const showUpTo = useCallback(
		(index: number) => setLimit((n) => Math.max(n, (Math.floor(index / pageSize) + 1) * pageSize)),
		[pageSize],
	);
	return { shown, more, loadMore, showUpTo };
}
