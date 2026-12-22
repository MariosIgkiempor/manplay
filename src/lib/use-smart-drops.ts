import { useQueryClient } from "@tanstack/react-query";
import { useMemo } from "react";
import type { SmartNode } from "#/lib/api.ts";
import {
	type AimAnswer,
	type DragPayload,
	type DropSide,
	type DropZone,
	isSidebarItem,
	type Landing,
	type SidebarItemDrag,
	useCarried,
	useDragPayload,
	useDropAim,
} from "#/lib/drag-drop.ts";
import { isSmartFoldOpen, setSmartFoldOpen } from "#/lib/open-smart-folds.ts";
import { movesToward, type OrderKey, previewOrder } from "#/lib/sidebar-order.ts";
import {
	isSmartFold,
	movedInTree,
	type SmartDrop,
	type SmartRowKey,
	smartDropFor,
	smartDropSide,
	smartFoldKey,
	smartRowKey,
	smartRows,
} from "#/lib/smart-rows.ts";
import { SMART_TREE_KEY, useMoveSmartItem } from "#/lib/use-smart.ts";

const draggedRow = (payload: DragPayload | null) =>
	payload?.type === "smart" ? payload.key : null;

/** Whether what `node` holds is drawn right under its row. */
const opensBelow = (node: SmartNode) =>
	isSmartFold(node) && node.children.length > 0 && isSmartFoldOpen(smartFoldKey(node));

/** Names the rows directly in the folder keyed `parent` (`null`: the top) as one list being put in order. */
const levelId = (parent: SmartRowKey | null) => `smart:${parent ?? ""}`;

/** How the row of `target`, in `level`, shows where a drop of `moved` on `side` of it goes. */
function rowAim(
	done: SmartDrop | null,
	moved: SmartRowKey,
	target: SmartNode,
	side: DropSide,
	level: { id: string; keys: readonly OrderKey[] },
): AimAnswer {
	if (done === null) {
		return null;
	}
	const { verdict, reorders } = done;
	if (side === "into" || !reorders) {
		return { side, mark: side === "into" ? "row" : "line", verdict };
	}
	const key = smartRowKey(target);
	return movesToward(level.keys, moved, key, side)
		? { side, mark: "none", verdict, place: { list: level.id, target: key, side } }
		: "hold";
}

/**
 * Dragging smart playlists and their folders in the sidebar: beside a neighbour it changes their
 * order, into a hand-made folder or beside a row elsewhere it moves there, onto the section's
 * heading it goes to the top. `tree` is where they are now.
 */
export function useSmartDrops(tree: readonly SmartNode[]) {
	const queryClient = useQueryClient();
	const move = useMoveSmartItem();
	const dragged = draggedRow(useDragPayload());
	const carried = draggedRow(useCarried());
	const aim = useDropAim();
	const rows = useMemo(() => new Map(smartRows(tree).map((row) => [row.key, row])), [tree]);

	const plan = (payload: DragPayload, target: SmartNode | null, side: DropSide) => {
		const movedKey = draggedRow(payload);
		const moved = movedKey === null ? undefined : rows.get(movedKey);
		const onto = target === null ? null : rows.get(smartRowKey(target));
		return moved === undefined || onto === undefined ? null : smartDropFor(moved, onto, side);
	};

	const drop = (payload: DragPayload, target: SmartNode | null, side: DropSide): Landing => {
		const done = plan(payload, target, side);
		if (done === null) {
			return "origin";
		}
		queryClient.setQueryData<SmartNode[]>(
			SMART_TREE_KEY,
			(old) => old && movedInTree(old, done.move),
		);
		move.mutate(done.move);
		if (target !== null && isSmartFold(target) && side === "into") {
			setSmartFoldOpen(smartFoldKey(target), true);
		}
		return done.reorders ? "origin" : "zone";
	};

	return {
		error: move.error,
		/** The row being carried, dimmed where it is. */
		carried,
		/** `nodes`, what the folder keyed `parent` holds, a dragged neighbour already in its new place. */
		ordered: (nodes: readonly SmartNode[], parent: SmartRowKey | null) =>
			previewOrder(nodes, smartRowKey, levelId(parent), dragged, aim?.place),
		/** How the row of `target` answers a dragged one; `siblings` are the rows beside it as drawn now. */
		aimAt:
			(target: SmartNode, parent: SmartRowKey | null, siblings: readonly OrderKey[]) =>
			(payload: SidebarItemDrag, share: number): AimAnswer => {
				if (payload.type !== "smart") {
					return null;
				}
				const side = smartDropSide(target, share, opensBelow(target));
				return payload.key === smartRowKey(target)
					? "hold"
					: rowAim(plan(payload, target, side), payload.key, target, side, {
							id: levelId(parent),
							keys: siblings,
						});
			},
		dropOn:
			(target: SmartNode) =>
			(payload: SidebarItemDrag, side: DropSide): Landing =>
				drop(payload, target, side),
		/** One resting on a closed hand-made folder opens it, to go in among what it holds. */
		restOn: (target: SmartNode): DropZone["rest"] =>
			target.type === "folder" && target.kind.kind === "hand"
				? (payload) => payload.type === "smart" && setSmartFoldOpen(smartFoldKey(target), true)
				: undefined,
		/** The section's heading, `heading` plus this: one dropped on it goes to the top. */
		headingZone: (heading: DropZone): DropZone => ({
			...heading,
			aim: (payload): AimAnswer => {
				const done = plan(payload, null, "into");
				return done && { side: "into", mark: "row", verdict: done.verdict };
			},
			drop: (payload, side) => (isSidebarItem(payload) ? drop(payload, null, side) : "origin"),
		}),
	};
}
