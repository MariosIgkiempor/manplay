import { type FocusEvent, useContext, useEffect, useLayoutEffect, useRef } from "react";
import { useDetail, useDetailNav } from "#/context/detail-context.ts";
import { PaneContext } from "#/context/pane-context.ts";
import { type PlayerApi, usePlayer } from "#/context/player-context.ts";
import { getActivePane } from "#/lib/active-pane.ts";
import type { Track } from "#/lib/api.ts";
import { type CursorPlace, reachAllows, useKeyScope } from "#/lib/keys.ts";
import { DOUBLE_PRESS_MS, isListMove, type ListMove, moveIndex } from "#/lib/list-keys.ts";
import { onRevealTrack } from "#/lib/reveal-playing.ts";
import { type ShortcutId, shortcutDef } from "#/lib/shortcuts.ts";
import { tagTargetFor } from "#/lib/tag-target.ts";
import { isTagging } from "#/lib/tagging-session.ts";
import { shortcutFor } from "#/lib/use-shortcuts.ts";
import { tagKeyFor, useToggleTag } from "#/lib/use-tag-keys.ts";
import type { TrackSelection } from "#/lib/use-track-selection.ts";

/** Holds each song row's key (`ListState.keyOf`), which is what the cursor remembers. */
export const ROW_KEY_ATTRIBUTE = "data-row-key";

/** Marks the row with the cursor, so it shows while the focus is elsewhere. */
export const CURSOR_ATTRIBUTE = "data-cursor";

/** What a song list knows when a key is pressed in it. */
interface ListState {
	tracks: readonly Track[];
	/** The key of the row showing `tracks[index]`, unique in the list. */
	keyOf: (track: Track, index: number) => string;
	selection: TrackSelection | undefined;
	/** Rows drawn so far; they come a page at a time as the list scrolls. */
	shownCount: number;
	more: boolean;
	loadMore: () => void;
	/** Draws rows until row `index` is among them. */
	showUpTo: (index: number) => void;
	/** Library songs open in the side panel; songs elsewhere (a USB drive) do not. */
	canOpen: boolean;
}

const PLAIN = { shiftKey: false, metaKey: false, ctrlKey: false } as const;
const SHIFT = { shiftKey: true, metaKey: false, ctrlKey: false } as const;

const extendsSelection = (move: ListMove) => move === "listExtendNext" || move === "listExtendPrev";

/** With Shift, the selection grows from the cursor's row to the row it moves to. */
function extendSelection(selection: TrackSelection, from: Track | undefined, to: Track) {
	if (selection.selected.size === 0 && from) {
		selection.click(from.id, PLAIN);
	}
	selection.click(to.id, SHIFT);
}

/** The songs a key acts on: the selection when the cursor's row is in it, else that row. */
function songsAt(state: ListState, track: Track): readonly Track[] {
	const { tracks, selection } = state;
	return selection?.selected.has(track.id) && selection.selected.size > 1
		? tracks.filter((t) => selection.selected.has(t.id))
		: [track];
}

/** A song list's rows, in order. */
const rowsOf = (list: HTMLElement | null) => [
	...(list?.querySelectorAll<HTMLElement>("[role=option]") ?? []),
];

/** Marks the row whose key is `key`, and only it. */
function markRow(list: HTMLElement | null, key: string | null) {
	const row = rowsOf(list).find((r) => key !== null && r.getAttribute(ROW_KEY_ATTRIBUTE) === key);
	for (const marked of list?.querySelectorAll(`[${CURSOR_ATTRIBUTE}]`) ?? []) {
		if (marked !== row) {
			marked.removeAttribute(CURSOR_ATTRIBUTE);
		}
	}
	row?.setAttribute(CURSOR_ATTRIBUTE, "");
}

type Go = ReturnType<typeof useDetailNav>;
type Action = { when: boolean; run: () => void };

/** Play next, add to the queue, and edit metadata: keys that act on the songs at the cursor. */
function songActions(state: ListState, track: Track, player: PlayerApi, go: Go) {
	const songs = songsAt(state, track);
	const [only] = songs;
	const target = tagTargetFor(songs);
	const edit = () => {
		if (songs.length === 1 && only) {
			go({ kind: "song", trackId: only.id, list: state.tracks.map((t) => t.id) });
		} else if (target) {
			go({ kind: "edit", target });
		}
	};
	return {
		listPlayNext: { when: true, run: () => player.playNext(songs) },
		listQueue: { when: true, run: () => player.addToQueue(songs) },
		listEdit: { when: state.canOpen, run: edit },
	} satisfies Partial<Record<ShortcutId, Action>>;
}

/**
 * Runs a list key that is not a move, on row `at`. False when it does nothing here, so the key
 * goes on: Escape with nothing selected still closes the side panel.
 */
function runAction(id: ShortcutId, at: number, state: ListState, player: PlayerApi, go: Go) {
	const { tracks, selection } = state;
	const track = tracks[at];
	const ids = () => tracks.map((t) => t.id);
	const actions: Partial<Record<ShortcutId, Action>> = {
		...(track && songActions(state, track, player, go)),
		listPlay: { when: track !== undefined, run: () => player.play(tracks, at) },
		listOpen: {
			when: state.canOpen && track !== undefined,
			run: () => track && go({ kind: "song", trackId: track.id, list: ids() }),
		},
		listSelect: {
			when: selection !== undefined && track !== undefined,
			run: () => track && selection?.toggle(track.id),
		},
		listSelectAll: { when: selection !== undefined, run: () => selection?.selectAll() },
		listClear: {
			when: selection !== undefined && selection.selected.size > 0,
			run: () => selection?.clear(),
		},
	};
	const action = actions[id];
	if (!action?.when) {
		return false;
	}
	action.run();
	return true;
}

/**
 * A song list's keys (`list` shortcuts, Vim's at first): J and K or the arrows move the cursor,
 * with Shift to select as it goes; gg and G go to the ends; Enter or O plays; L or → opens the
 * song in the side panel; X selects; Escape clears; P plays next, ⇧P queues, ⌘E edits metadata,
 * and a tag's own key turns the tag on or off for the songs at the cursor. The player's keys
 * (Space, E, A) come before the list wherever the focus is, and every other key is left to the
 * app, so its keys (/, ]) work here too.
 *
 * The cursor is the list's own: the key of a row, kept while menus, cards and the side panel
 * take the focus, and set by a press or focus on a row. The focus follows it while the list's
 * pane is active (`key-routing.ts`); otherwise the row is only marked (`CURSOR_ATTRIBUTE`). Put
 * `listRef` and `onFocus` on the listbox and `ROW_KEY_ATTRIBUTE` on each row.
 */
export function useListKeys(state: ListState) {
	const player = usePlayer();
	const go = useDetailNav();
	const toggleTag = useToggleTag();
	const pane = useContext(PaneContext);
	const listRef = useRef<HTMLDivElement>(null);
	const cursor = useRef<string | null>(null);
	const lastG = useRef(0);
	const latest = useRef(state);
	latest.current = state;

	const rows = () => rowsOf(listRef.current);
	const cursorAt = () =>
		cursor.current === null
			? -1
			: rows().findIndex((row) => row.getAttribute(ROW_KEY_ATTRIBUTE) === cursor.current);
	const mark = () => markRow(listRef.current, cursor.current);
	// Rows drawn again (sorted, filtered, a page more) keep the mark on the cursor's row.
	useLayoutEffect(mark);

	/** Puts the cursor on row `i`, and the focus too while the list's pane is active. */
	const place = (
		i: number,
		{ focus = getActivePane() === pane, block = "nearest" as ScrollLogicalPosition } = {},
	): boolean => {
		const row = rows()[i];
		if (!row) {
			return false;
		}
		cursor.current = row.getAttribute(ROW_KEY_ATTRIBUTE);
		mark();
		if (focus) {
			row.focus({ preventScroll: true });
		}
		row.scrollIntoView({ block });
		return true;
	};
	const placeLatest = useRef(place);
	placeLatest.current = place;

	/** g alone waits for a second g, as in Vim; true once the pair is complete. */
	const secondG = () => {
		const now = performance.now();
		const double = now - lastG.current < DOUBLE_PRESS_MS;
		lastG.current = double ? 0 : now;
		return double;
	};

	/** Puts the cursor on the last song, drawing the rest of the list first when it is longer. */
	const toLast = (focus?: boolean) => {
		if (!latest.current.more) {
			return place(rows().length - 1, focus === undefined ? {} : { focus });
		}
		latest.current.loadMore();
		requestAnimationFrame(() => place(rows().length - 1, focus === undefined ? {} : { focus }));
		return true;
	};

	const move = (id: ListMove, at: number) => {
		const { tracks, selection, shownCount, more, loadMore } = latest.current;
		if (id === "listLast") {
			toLast();
			return;
		}
		const to = moveIndex(id, at, shownCount) ?? -1;
		const target = tracks[to];
		if (target === undefined) {
			return;
		}
		if (to >= shownCount - 1 && more) {
			loadMore();
		}
		if (extendsSelection(id) && selection) {
			extendSelection(selection, tracks[at], target);
		}
		place(to);
	};

	/** Runs the key's action; false when it is not one of the list's here. */
	const run = (id: ShortcutId, e: KeyboardEvent): boolean => {
		const at = cursorAt();
		if (id === "listFirst" && e.code === "KeyG") {
			if (secondG()) {
				place(0);
			}
			return true;
		}
		if (isListMove(id)) {
			move(id, at);
			return true;
		}
		return runAction(id, at, latest.current, player, go);
	};

	/**
	 * A tag key, on the songs at the cursor; false when it is not one (`tagKeyFor`) or the list has
	 * no cursor. While tagging while listening it is left to the app, for the playing song.
	 */
	const runTagKey = (e: KeyboardEvent): boolean => {
		const tagId = isTagging() ? null : tagKeyFor(e);
		const track = latest.current.tracks[cursorAt()];
		if (tagId === null || track === undefined) {
			return false;
		}
		toggleTag(
			tagId,
			songsAt(latest.current, track).map((t) => t.id),
		);
		return true;
	};

	useKeyScope({
		name: `song list (${pane})`,
		// With no cursor yet it only takes the moves that put one in it, after everything else.
		get layer() {
			return cursorAt() < 0 ? "entry" : "list";
		},
		pane,
		onKey: (e, reach) => {
			const id = shortcutFor(e, "list")?.id;
			const mod = e.metaKey || e.ctrlKey;
			if (id !== undefined && reachAllows(reach, shortcutDef(id), mod) && run(id, e)) {
				return true;
			}
			return reach === "all" && runTagKey(e);
		},
		cursorTo: (where: CursorPlace) => {
			if (where === "cursor") {
				const at = cursorAt();
				return at >= 0 && place(at, { focus: true });
			}
			return where === "first" ? place(0, { focus: true }) : toLast(true);
		},
	});

	// The app's "find the playing song" key: draw rows down to the song, then put the cursor on it.
	useEffect(
		() =>
			onRevealTrack({
				has: (trackId) => latest.current.tracks.some((t) => t.id === trackId),
				inPage: () => listRef.current?.closest("main") != null,
				reveal: (trackId) => {
					const index = latest.current.tracks.findIndex((t) => t.id === trackId);
					latest.current.showUpTo(index);
					requestAnimationFrame(() => placeLatest.current(index, { focus: true, block: "center" }));
				},
			}),
		[],
	);

	// The song opened in a card or the side panel takes the cursor, so keys after it act there.
	const view = useDetail().view;
	const openId = view?.kind === "song" ? view.trackId : null;
	useEffect(() => {
		const { tracks, keyOf } = latest.current;
		const index = tracks.findIndex((t) => t.id === openId);
		const track = tracks[index];
		if (track) {
			cursor.current = keyOf(track, index);
			markRow(listRef.current, cursor.current);
		}
	}, [openId]);

	/** A row pressed or focused takes the cursor. */
	const onFocus = (e: FocusEvent) => {
		const row = e.target.closest("[role=option]");
		if (row && listRef.current?.contains(row)) {
			cursor.current = row.getAttribute(ROW_KEY_ATTRIBUTE);
			mark();
		}
	};

	return { listRef, onFocus };
}
