import { useState } from "react";
import { useActionState } from "#/lib/action-state.ts";
import type { Tag } from "#/lib/api.ts";
import {
	type Aim,
	type AimAnswer,
	type DragPayload,
	type DropSide,
	type DropZone,
	isSidebarItem,
	type Landing,
	opensFolds,
	type SidebarItemDrag,
	useCarried,
	useDragPayload,
	useDropAim,
} from "#/lib/drag-drop.ts";
import { popLanded } from "#/lib/drop-motion.ts";
import { type TagMove, tagMoveFor, tagMoveVerdict, tagParentKey } from "#/lib/sidebar-drop.ts";
import {
	movesToward,
	type OrderKey,
	type OrderList,
	orderItems,
	orderListId,
	placeKey,
	placeLast,
	previewOrder,
	saveOrder,
	useStoredOrders,
} from "#/lib/sidebar-order.ts";
import type { TagNode } from "#/lib/tag-tree.ts";

/** A tag's key in the tree, in its siblings' order and in the open set: its full name lowercased. */
export const tagKey = (node: TagNode): OrderKey => node.name.toLowerCase();

/** The kept order of the subtags of the tag keyed `parent` (`""`: the top level). */
const tagList = (parent: string): OrderList => ({ kind: "tags", parent });

/** Over the top or bottom edge of a row a dragged tag goes beside it; over the middle, into it. */
function tagSide(share: number, opensBelow: boolean): DropSide {
	if (share < 0.25) {
		return "before";
	}
	// An open tag's subtags are right under it: dropping low on it goes in among them.
	return share > 0.75 && !opensBelow ? "after" : "into";
}

/** Siblings say nothing over each other: the list already shows the tag in its new place. */
const QUIET_MOVE = { accepts: true, verb: "" } as const;

/** A tag dropped under another tag (or to the top): its name before and after, and where it landed. */
interface TagDrop {
	from: string;
	to: string;
	row: HTMLElement;
}

/** The tag being dragged, when it is one. */
const draggedTagName = (payload: DragPayload | null) =>
	payload?.type === "tag" ? payload.name.toLowerCase() : null;

/** How a row says what a tag dropped on it would do. */
function tagAim(plan: TagMove, target: TagNode, side: DropSide): Aim {
	if (plan.kind === "reorder" && side !== "into") {
		const list = orderListId(tagList(tagParentKey(target.name)));
		return {
			side,
			mark: "none",
			verdict: QUIET_MOVE,
			place: { list, target: tagKey(target), side },
		};
	}
	return {
		side,
		mark: side === "into" ? "row" : "line",
		verdict: tagMoveVerdict(plan, target.name, side),
	};
}

interface Options {
	tags: readonly Tag[];
	/** The top-level tags. */
	tree: readonly TagNode[];
	isOpen: (key: OrderKey) => boolean;
	/** Opens a tag's subtags, so a tag moved in among them shows. */
	openTag: (key: OrderKey) => void;
	/** Moves the tag `from` to `to` with its subtags and songs (`useTagMove`). */
	rename: (from: string, to: string) => Promise<void>;
	/** Asks before a move that merges two tags into one. */
	askMerge: (from: string, to: string, count: number) => void;
}

/**
 * Dragging tags in the sidebar: beside a sibling it changes their order (kept on this device),
 * into another tag or beside a tag elsewhere it moves under that parent, taking its subtags and
 * songs; onto the Tags heading it goes to the top level.
 */
export function useTagDrops({ tags, tree, isOpen, openTag, rename, askMerge }: Options) {
	const orders = useStoredOrders();
	const draggedTag = draggedTagName(useDragPayload());
	const carriedTag = draggedTagName(useCarried());
	const aim = useDropAim();
	const [error, setError] = useState<unknown>(null);
	const exists = (name: string) => tags.some((t) => t.name.toLowerCase() === name.toLowerCase());
	const countOf = (name: string) =>
		tags.find((t) => t.name.toLowerCase() === name.toLowerCase())?.trackCount ?? 0;

	/** `nodes`, the subtags of `parent`, in the user's order, a dragged sibling already in its new place. */
	const ordered = (nodes: readonly TagNode[], parent: OrderKey) => {
		const id = orderListId(tagList(parent));
		return previewOrder(orderItems(nodes, tagKey, orders[id]), tagKey, id, draggedTag, aim?.place);
	};

	const moving = useActionState(({ from, to }: TagDrop) => rename(from, to), {
		onDone: (_, { row }) => {
			setError(null);
			popLanded(row);
		},
		onFailed: setError,
	});

	/** Keeps the moved tag's new place among the subtags of its new parent. */
	const placeMoved = (
		newKey: OrderKey,
		target: TagNode | null,
		siblings: readonly OrderKey[],
		side: DropSide,
	) => {
		if (target !== null && side !== "into") {
			saveOrder(
				tagList(tagParentKey(target.name)),
				placeKey(siblings, newKey, tagKey(target), side),
			);
			return;
		}
		const parent = target === null ? "" : tagKey(target);
		const children = ordered(target === null ? tree : target.children, parent).map(tagKey);
		saveOrder(tagList(parent), placeLast(children, newKey));
		if (target !== null && !isOpen(parent)) {
			openTag(parent);
		}
	};

	/**
	 * Puts the dropped tag on `side` of `target` (`null`: the Tags heading), among `siblings`
	 * (the keys `target` sits among); `row` is where it landed.
	 */
	const dropTag = (
		payload: SidebarItemDrag,
		target: TagNode | null,
		siblings: readonly OrderKey[],
		side: DropSide,
		row: HTMLElement,
	): Landing => {
		if (payload.type !== "tag") {
			return "origin";
		}
		const plan = tagMoveFor(payload.name, target?.name ?? null, side, exists);
		if (plan.kind === "reorder" && target !== null && side !== "into") {
			const moved = payload.name.toLowerCase();
			saveOrder(
				tagList(tagParentKey(target.name)),
				placeKey(siblings, moved, tagKey(target), side),
			);
			return "origin";
		}
		if (plan.kind !== "rename") {
			return "origin";
		}
		if (plan.merges) {
			// The two become the one already there, which keeps its place.
			askMerge(payload.name, plan.to, countOf(payload.name));
		} else {
			placeMoved(plan.to.toLowerCase(), target, siblings, side);
			void moving.start({ from: payload.name, to: plan.to, row }, [row]);
		}
		return "zone";
	};

	return {
		ordered,
		/** The key of the tag being carried, dimmed where it is. */
		carriedTag,
		error,
		dropTag,
		/**
		 * How the row of `target` answers a dragged tag; `opensBelow` when its subtags show under it,
		 * `siblings` the keys of the tags beside it as drawn now.
		 */
		aimTag:
			(target: TagNode, opensBelow: boolean, siblings: readonly OrderKey[]) =>
			(payload: SidebarItemDrag, share: number): AimAnswer => {
				if (payload.type !== "tag") {
					return null;
				}
				const moved = payload.name.toLowerCase();
				const side = tagSide(share, opensBelow);
				const plan = tagMoveFor(payload.name, target.name, side, exists);
				const backwards =
					plan.kind === "reorder" &&
					side !== "into" &&
					!movesToward(siblings, moved, tagKey(target), side);
				return moved === tagKey(target) || backwards ? "hold" : tagAim(plan, target, side);
			},
		/** A drag resting on a folded tag with subtags opens it (not a group being moved). */
		restOn:
			(target: TagNode) =>
			(payload: DragPayload): void => {
				if (opensFolds(payload) && target.children.length > 0 && !isOpen(tagKey(target))) {
					openTag(tagKey(target));
				}
			},
		/** The Tags heading, `heading` plus this: a tag dropped on it goes to the top level. */
		headingZone: (heading: DropZone): DropZone => ({
			...heading,
			aim: (payload): AimAnswer =>
				payload.type === "tag"
					? {
							side: "into",
							mark: "row",
							verdict: tagMoveVerdict(tagMoveFor(payload.name, null, "into", exists), null, "into"),
						}
					: null,
			drop: (payload, side, element) =>
				isSidebarItem(payload) ? dropTag(payload, null, [], side, element) : "origin",
		}),
	};
}
