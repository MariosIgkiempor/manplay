import { type FocusEvent, useContext, useRef } from "react";
import { PaneContext } from "#/context/pane-context.ts";
import { getActivePane } from "#/lib/active-pane.ts";
import { type CursorPlace, reachAllows, useKeyScope } from "#/lib/keys.ts";
import { DOUBLE_PRESS_MS, type GridMove, gridMoveIndex, isGridMove } from "#/lib/list-keys.ts";
import { shortcutDef } from "#/lib/shortcuts.ts";
import { shortcutFor } from "#/lib/use-shortcuts.ts";

/** Marks the control that opens a tile in a grid (an album, an artist): where focus goes. */
export const GRID_ITEM_ATTRIBUTE = "data-grid-item";

/** Tiles in the first row: the grid's width in tiles as it is laid out now. */
function columnsOf(items: readonly HTMLElement[]): number {
	const top = items[0]?.getBoundingClientRect().top;
	return items.filter((item) => item.getBoundingClientRect().top === top).length;
}

/**
 * Keys for a grid of tiles, with the song lists' keys read across and down: J and K (or ↓ ↑) a
 * row down or up, L and H (or → ←) the next or previous tile, gg and G the ends. Enter and Space
 * press the focused tile, as on any button. Like a song list's, the cursor is the grid's own
 * (the tile last pressed, focused or moved to), and the focus follows it while the grid's pane is
 * active. Spread `props` on the grid; mark each tile's main button with `GRID_ITEM_ATTRIBUTE`.
 */
export function useTileGridKeys({ more, loadMore }: { more: boolean; loadMore: () => void }) {
	const pane = useContext(PaneContext);
	const gridRef = useRef<HTMLDivElement>(null);
	const cursor = useRef<HTMLElement | null>(null);
	const lastG = useRef(0);
	const items = () => [
		...(gridRef.current?.querySelectorAll<HTMLElement>(`[${GRID_ITEM_ATTRIBUTE}]`) ?? []),
	];
	const cursorAt = () => (cursor.current?.isConnected ? items().indexOf(cursor.current) : -1);
	const focusItem = (i: number, focus = getActivePane() === pane): boolean => {
		const item = items()[i];
		if (!item) {
			return false;
		}
		cursor.current = item;
		if (focus) {
			item.focus({ preventScroll: true });
		}
		item.scrollIntoView({ block: "nearest" });
		return true;
	};

	/** g alone waits for a second g, as in Vim; true once the pair is complete. */
	const secondG = () => {
		const now = performance.now();
		const double = now - lastG.current < DOUBLE_PRESS_MS;
		lastG.current = double ? 0 : now;
		return double;
	};

	/** Moves the cursor; false when the grid has no tiles to move to. */
	const move = (id: GridMove): boolean => {
		const all = items();
		const columns = columnsOf(all);
		const to = gridMoveIndex(id, cursorAt(), all.length, columns);
		if (to === null) {
			return false;
		}
		// Tiles come a page at a time; past the last drawn row, draw the next page.
		if (more && (id === "listLast" || to >= all.length - columns)) {
			loadMore();
		}
		return focusItem(to);
	};

	useKeyScope({
		name: `tile grid (${pane})`,
		// With no cursor yet it only takes the moves that put one in it, after everything else.
		get layer() {
			return cursorAt() < 0 ? "entry" : "list";
		},
		pane,
		onKey: (e, reach) => {
			const id = shortcutFor(e, "list")?.id;
			if (
				id === undefined ||
				!isGridMove(id) ||
				!reachAllows(reach, shortcutDef(id), e.metaKey || e.ctrlKey)
			) {
				return false;
			}
			if (id !== "listFirst" || e.code !== "KeyG") {
				return move(id);
			}
			if (secondG()) {
				focusItem(0);
			}
			return items().length > 0;
		},
		cursorTo: (where: CursorPlace) => {
			const at = where === "cursor" ? cursorAt() : where === "first" ? 0 : items().length - 1;
			return at >= 0 && focusItem(at, true);
		},
	});

	/** A tile pressed or focused takes the cursor. */
	const onFocus = (e: FocusEvent) => {
		const item = e.target.closest<HTMLElement>(`[${GRID_ITEM_ATTRIBUTE}]`);
		if (item && gridRef.current?.contains(item)) {
			cursor.current = item;
		}
	};

	return { ref: gridRef, props: { onFocus } };
}
