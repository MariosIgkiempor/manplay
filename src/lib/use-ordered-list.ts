import { useMemo } from "react";
import {
	type AimAnswer,
	type DragPayload,
	type DropSide,
	type DropZone,
	type Landing,
	opensFolds,
	useCarried,
	useDragPayload,
	useDropAim,
} from "#/lib/drag-drop.ts";
import {
	movesToward,
	type OrderKey,
	type OrderList,
	orderItems,
	orderListId,
	placeKey,
	previewOrder,
	saveOrder,
	useStoredOrder,
} from "#/lib/sidebar-order.ts";

/** What a sidebar item says when dragged over another of its list: nothing, the list shows it. */
const REORDER_VERDICT = { accepts: true, verb: "" } as const;

/**
 * A list in the sidebar the user can drag into their own order: its items in that order, shown
 * already in their new place while one is dragged over the others, and what each row does with
 * a dragged item of the list.
 */
export function useOrderedList<Item>(
	list: OrderList,
	items: readonly Item[],
	keyOf: (item: Item) => OrderKey,
	/** The dragged thing's key, when it is an item of this list. */
	movedKeyOf: (payload: DragPayload) => OrderKey | null,
) {
	const stored = useStoredOrder(list);
	const id = orderListId(list);
	const ordered = useMemo(() => orderItems(items, keyOf, stored), [items, keyOf, stored]);
	const payload = useDragPayload();
	const aim = useDropAim();
	const carried = useCarried();
	const moved = payload === null ? null : movedKeyOf(payload);
	const keys = ordered.map(keyOf);
	const shown = previewOrder(ordered, keyOf, id, moved, aim?.place);
	const shownKeys = shown.map(keyOf);
	return {
		/** The items as the list shows them now. */
		shown,
		/** True for the item being carried, which stays dim in its new place. */
		isCarried: (key: OrderKey) => carried !== null && movedKeyOf(carried) === key,
		/** How the row of `key` answers a dragged item of this list: before or after it. */
		aimAt:
			(key: OrderKey) =>
			(dragged: DragPayload, share: number): AimAnswer => {
				const movedKey = movedKeyOf(dragged);
				if (movedKey === null) {
					return null;
				}
				if (movedKey === key) {
					return "hold";
				}
				const side = share < 0.5 ? "before" : "after";
				if (!movesToward(shownKeys, movedKey, key, side)) {
					return "hold";
				}
				return {
					side,
					mark: "none",
					verdict: REORDER_VERDICT,
					place: { list: id, target: key, side },
				};
			},
		/** Keeps the new order; the card lands in the item's row, already in its place. */
		dropAt:
			(key: OrderKey) =>
			(dragged: DragPayload, side: DropSide): Landing => {
				const movedKey = movedKeyOf(dragged);
				if (movedKey !== null && side !== "into") {
					saveOrder(list, placeKey(keys, movedKey, key, side));
				}
				return "origin";
			},
	};
}

/** A folded group's heading opens once something being dragged rests on it (not another group). */
export function unfoldOnRest(closed: boolean, unfold: () => void): DropZone {
	return {
		rest: (payload) => {
			if (closed && opensFolds(payload)) {
				unfold();
			}
		},
	};
}
