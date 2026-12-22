/**
 * Moving items of a list a person keeps in their own order (a playlist's songs) to another place
 * in it: where a drop beside an item puts them, and the list once they are there.
 */

/** Which side of the item under the pointer a drop goes. */
export type BesideSide = "before" | "after";

/**
 * The item the moved ones go right after when dropped on `side` of `target`: `target` itself, or
 * the one before it; `null` for the start of the list. An item being moved is never the answer,
 * as it will not be there.
 */
export function placeAfter<Id>(
	ids: readonly Id[],
	moved: ReadonlySet<Id>,
	target: Id,
	side: BesideSide,
): Id | null {
	const at = ids.indexOf(target);
	const last = side === "after" ? at : at - 1;
	for (let i = last; i >= 0; i--) {
		const id = ids[i];
		if (id !== undefined && !moved.has(id)) {
			return id;
		}
	}
	return null;
}

/** `ids` with `moved` taken out and put, in the order given, right after `after` (`null`: first). */
export function movedAfter<Id>(ids: readonly Id[], moved: readonly Id[], after: Id | null): Id[] {
	const going = new Set(moved);
	const rest = ids.filter((id) => !going.has(id));
	const at = after === null ? 0 : rest.indexOf(after) + 1;
	return [...rest.slice(0, at), ...moved.filter((id) => ids.includes(id)), ...rest.slice(at)];
}
