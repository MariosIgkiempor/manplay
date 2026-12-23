import { Activity, Check, KeyRound, ListChecks, ListStart, Pause, Play, X } from "lucide-react";
import * as React from "react";
import {
	createContext,
	type FocusEvent,
	type KeyboardEvent,
	type MouseEvent,
	memo,
	type ReactElement,
	type ReactNode,
	type PointerEvent as ReactPointerEvent,
	type Ref,
	useContext,
	useMemo,
	useRef,
	useState,
} from "react";
import { AddToPlaylistMenu } from "#/components/add-to-playlist-menu.tsx";
import { InlineEdit, InlineInput } from "#/components/inline-edit.tsx";
import { LoadMore } from "#/components/load-more.tsx";
import { type MenuAction, type MenuEntry, RowMenu } from "#/components/menu.tsx";
import { MoreButton } from "#/components/more-button.tsx";
import { EmptyState } from "#/components/page.tsx";
import { type SwipeAction, SwipeActions } from "#/components/phone/swipe-actions.tsx";
import { Song } from "#/components/song.tsx";
import { SortMenu } from "#/components/sort-menu.tsx";
import { Stat, StatusBar } from "#/components/status-bar.tsx";
import { SyncBadge } from "#/components/sync-badge.tsx";
import { Button } from "#/components/ui/button.tsx";
import { KeyChip } from "#/components/vinyl/key-chip.tsx";
import { BeatLoader } from "#/components/vinyl/states.tsx";
import { PanelScopeContext, useDetail, useDetailNav } from "#/context/detail-context.ts";
import { PanelBarActions, useHasPanelBar } from "#/context/panel-bar.tsx";
import { usePlayer } from "#/context/player-context.ts";
import { TrackOrderContext } from "#/context/track-order.ts";
import { syncState } from "#/lib/albums.ts";
import type { Track } from "#/lib/api.ts";
import { useOfferSongs } from "#/lib/choosing-songs.ts";
import { askConfirm, type ConfirmQuestion } from "#/lib/confirm.ts";
import { holdingSongs } from "#/lib/destination-role.ts";
import {
	carriedSongIds,
	type DragPayload,
	type DropZone,
	songsDrag,
	startDrag,
	useCarried,
	useDropZone,
} from "#/lib/drag-drop.ts";
import { duration } from "#/lib/format.ts";
import { isFragment } from "#/lib/fragment.ts";
import {
	GROW_CELL_ATTRIBUTE,
	GROW_FROM_ATTRIBUTE,
	GROW_OPENER_ATTRIBUTE,
} from "#/lib/grow-card.ts";
import { isTyping } from "#/lib/keyboard.ts";
import { LIST_GROUP, useListMotion } from "#/lib/list-motion.ts";
import { placeAfter } from "#/lib/list-reorder.ts";
import { camelot, formatBpm, keyName, normalizeKey } from "#/lib/musical-key.ts";
import { listNames } from "#/lib/names.ts";
import { PAGE_SIDES, ROW_CHOSEN, ROW_HOVER, ROW_RULE, ROWS } from "#/lib/page-layout.ts";
import { paintHandlers, useBrush, useInStroke } from "#/lib/paint-mode.ts";
import { askName, nonBlankName } from "#/lib/phone-name.ts";
import { setPhonePlayer } from "#/lib/phone-player-open.ts";
import { useSyncTargets } from "#/lib/queries.ts";
import type { ListSort, SongSort, SortOption } from "#/lib/sorting.ts";
import { parseBpm } from "#/lib/track-fields.ts";
import { tourTarget } from "#/lib/tutorial-script.ts";
import { ROW_KEY_ATTRIBUTE, useListKeys } from "#/lib/use-list-keys.ts";
import { usePhoneLayout, useTouch } from "#/lib/use-phone-layout.ts";
import { PAGE_SIZE, useProgressive } from "#/lib/use-progressive.ts";
import { useQueueing } from "#/lib/use-queueing.ts";
import { shortcutFor } from "#/lib/use-shortcuts.ts";
import type { InlineField } from "#/lib/use-track-edit.ts";
import { type TrackSelection, useTrackSelection } from "#/lib/use-track-selection.ts";
import { cn } from "#/lib/utils.ts";
import { FIGURE } from "#/lib/vinyl.ts";

// What a list does with its songs is a part it is given, as a child: `readParts` reads them.

/** Songs can be taken out of what the list is of (a playlist, a tag): a menu entry, a × and a swipe. */
interface RemoveProps {
	/** What they are taken out of, as the entry says it: "playlist", "tag". */
	from: string;
	icon: ReactNode;
	/** Takes the songs out, given with their places in the list. */
	onRemove: (songs: readonly Track[], at: readonly number[]) => void;
	/** Asked before the menu's entry (and a swipe) takes them out; the × does not ask. */
	ask?: (songs: readonly Track[]) => ConfirmQuestion;
	/** A × of the list owner's own, in place of the list's. */
	button?: (track: Track, index: number) => ReactNode;
}

interface ReorderProps {
	/** Puts `songs`, in the order given, right after `after`; first in the list when it is `null`. */
	onMove: (songs: readonly Track[], after: Track | null) => void;
}

/** The songs' title, BPM and key are edited in place, and their tags taken off. */
interface EditProps {
	save: (track: Track, field: InlineField, value: string) => void;
	untag: (track: Track, tag: string) => void;
}

interface MenuProps {
	/** Leaves out Go to album and Go to artist, on the album's own card. */
	noGoTo?: boolean;
}

interface Parts {
	select: boolean;
	dragOut: boolean;
	paint: boolean;
	opens: boolean;
	sync: boolean;
	pages: boolean;
	menu: MenuProps | null;
	edit: EditProps | null;
	remove: RemoveProps | null;
	reorder: ReorderProps | null;
}

/** Rows can be chosen: a click with Shift or ⌘, X and ⌘A; with a finger, a tick. */
function Select(): null {
	return null;
}

/** Songs are dragged out of the list onto a playlist or tag in the sidebar. */
function DragOut(): null {
	return null;
}

/** While a tag is the brush (`paint-mode.ts`), a press on a row paints it. */
function Paint(): null {
	return null;
}

/** A song opens in its card: its title, L, ⌘E. */
function Opens(): null {
	return null;
}

/** Each row shows how far its song is synced to the places that hold songs. */
function Sync(): null {
	return null;
}

/** Rows are drawn a page at a time as the list scrolls; without it every row is drawn at once. */
function Pages(): null {
	return null;
}

/**
 * A right-click on a row opens the library's song menu for the songs at it, and a phone's swipe
 * offers Play next. Without it the menu holds only what the list's own parts add.
 */
function Menu(_props: MenuProps): null {
	return null;
}

function Edit(_props: EditProps): null {
	return null;
}

function Remove(_props: RemoveProps): null {
	return null;
}

/**
 * The list is in an order of the person's own: its songs are dragged to another place in it. A
 * page adds it only while the list shows that order, and with `DragOut`.
 */
function Reorder(_props: ReorderProps): null {
	return null;
}

type Flag = "select" | "dragOut" | "paint" | "opens" | "sync" | "pages";

/**
 * What a child of the list is, as `readParts` reads it: marked on the part rather than told by its
 * function, which a hot reload of this file replaces while the pages keep the ones they had.
 */
type Mark = Flag | "menu" | "edit" | "remove" | "reorder" | "cover";

const markOf = (type: unknown): Mark | undefined => (type as { mark?: Mark }).mark;

Select.mark = "select";
DragOut.mark = "dragOut";
Paint.mark = "paint";
Opens.mark = "opens";
Sync.mark = "sync";
Pages.mark = "pages";
Menu.mark = "menu";
Edit.mark = "edit";
Remove.mark = "remove";
Reorder.mark = "reorder";

/** Calls `visit` on each element in `children`, inside fragments too. */
function eachElement(children: ReactNode, visit: (element: ReactElement) => void) {
	React.Children.forEach(children, (child) => {
		if (!React.isValidElement<{ children?: ReactNode }>(child)) {
			return;
		}
		if (isFragment(child.type)) {
			eachElement(child.props.children, visit);
		} else {
			visit(child);
		}
	});
}

/**
 * What the list's children say it does. A part given twice counts as given last, so a composition
 * such as `LibrarySongs` can be told otherwise by what is added after its own parts.
 */
function readParts(children: ReactNode): Parts {
	const parts: Parts = {
		select: false,
		dragOut: false,
		paint: false,
		opens: false,
		sync: false,
		pages: false,
		menu: null,
		edit: null,
		remove: null,
		reorder: null,
	};
	eachElement(children, ({ type, props }) => {
		const mark = markOf(type);
		if (mark === "menu") {
			parts.menu = props as MenuProps;
		} else if (mark === "edit") {
			parts.edit = props as EditProps;
		} else if (mark === "remove") {
			parts.remove = props as RemoveProps;
		} else if (mark === "reorder") {
			parts.reorder = props as ReorderProps;
		} else if (mark !== undefined && mark !== "cover") {
			parts[mark] = true;
		}
	});
	return parts;
}

/**
 * What the rows and their cells read of their list. It stays the same while songs are chosen,
 * played, opened and dragged, so a row draws again only when what it shows changes (`SongRow`).
 */
interface ListState {
	songs: readonly Track[];
	ids: readonly number[];
	keyOf: (track: Track, index: number) => string;
	parts: Parts;
	/**
	 * Used with a finger: a tap on a row plays its song, its links and fields are plain text (they
	 * are in its menu), and a button opens the menu.
	 */
	touch: boolean;
	/** A window as narrow as a phone, where a song is renamed in a sheet. */
	narrow: boolean;
	/**
	 * A finger on a window as narrow as a phone: BPM and key at the row's end, the menu opened by a
	 * long press (its button kept for screen readers), and the row's actions behind a left swipe.
	 */
	phone: boolean;
	/** In the side panel, too narrow for tag chips; the right-click menu still manages tags. */
	inPanel: boolean;
	/** How many places hold songs, which each row's sync badge counts against. */
	places: number;
	/** The selection as it is when a row is pressed; none without `SongList.Select`. */
	selection: () => TrackSelection | undefined;
	play: (index: number) => void;
	playNext: (songs: readonly Track[]) => void;
	openSong: (track: Track) => void;
	/** The songs a drag takes: the whole selection when the row is in it, else the row. */
	songsAt: (track: Track) => readonly Track[];
	/** What the list's own parts add to the menu of `songs`, at places `at`. */
	own: (songs: readonly Track[], at: readonly number[]) => MenuEntry[];
}

/** What the list draws around its rows from, which changes as songs are chosen, drawn and dragged. */
interface ListView {
	selection: TrackSelection | undefined;
	/** Songs are being chosen with a finger, so a tap chooses one instead of playing it. */
	choosing: boolean;
	page: { shown: readonly Track[]; more: boolean; loadMore: () => void };
	listbox: {
		ref: Ref<HTMLDivElement>;
		onFocus: (e: FocusEvent) => void;
	};
	/** Dragged away to a playlist or tag, and not dropped yet: dimmed. */
	carried: ReadonlySet<number>;
	empty: ReactNode;
}

const ListContext = createContext<ListState | null>(null);
const ViewContext = createContext<ListView | null>(null);

/** The song list a part is in. */
function useSongList(): ListState {
	const list = useContext(ListContext);
	if (list === null) {
		throw new Error("A song list's parts go inside <SongList>");
	}
	return list;
}

function useListView(): ListView {
	const view = useContext(ViewContext);
	if (view === null) {
		throw new Error("A song list's parts go inside <SongList>");
	}
	return view;
}

/** The menu entry of the Remove part for `songs`, if the list has it. */
function removeEntries(
	remove: RemoveProps | null,
	songs: readonly Track[],
	at: readonly number[],
): MenuEntry[] {
	if (remove === null || songs.length === 0) {
		return [];
	}
	const { from, icon, onRemove, ask } = remove;
	const label = songs.length === 1 ? `Remove from ${from}` : `Remove ${songs.length} from ${from}`;
	return [
		{
			label: ask ? `${label}…` : label,
			icon,
			destructive: true,
			onSelect: () => {
				if (ask) {
					void askConfirm(ask(songs)).then((yes) => yes && onRemove(songs, at));
				} else {
					onRemove(songs, at);
				}
			},
		},
	];
}

const byId = (track: Track) => String(track.id);

/**
 * Songs, a row each: the songs are in the order shown, and what the list does with them is the
 * parts it is given (`SongList.Select`, `SongList.Menu`, …), which `SongList.Rows` draws.
 * `keyOf` names each row when the same song can be listed twice; the song's id otherwise.
 */
export function SongList({
	songs,
	keyOf = byId,
	empty,
	children,
}: {
	songs: readonly Track[];
	keyOf?: (track: Track, index: number) => string;
	/** Shown in place of the rows when there are no songs. */
	empty?: ReactNode;
	children: ReactNode;
}) {
	const parts = useMemo(() => readParts(children), [children]);
	const player = usePlayer();
	const queueing = useQueueing();
	const go = useDetailNav();
	const inPanel = useContext(PanelScopeContext);
	const touch = useTouch();
	const narrow = usePhoneLayout();
	const phone = narrow && touch;
	const anySelection = useTrackSelection(songs);
	const selection = parts.select ? anySelection : undefined;
	const choosing = touch && selection !== undefined && selection.choosing;
	const carried = carriedSongIds(useCarried());
	const places = holdingSongs(useSyncTargets().data ?? []).length;
	const ids = useMemo(() => songs.map((t) => t.id), [songs]);
	// What a press reads as it comes, so the rows need not draw again as these change.
	const latest = useRef({ player, queueing, go, selection });
	latest.current = { player, queueing, go, selection };
	const list = useMemo((): ListState => {
		const inList = new Set(ids);
		const selectionNow = () => latest.current.selection;
		return {
			songs,
			ids,
			keyOf,
			parts,
			touch,
			narrow,
			phone,
			inPanel,
			places,
			selection: selectionNow,
			play: (index) => latest.current.player.play(songs, index),
			playNext: (some) => latest.current.queueing.playNext(some),
			openSong: (track) => latest.current.go({ kind: "song", trackId: track.id, list: ids }),
			songsAt: (track) => {
				const now = selectionNow();
				return now?.selected.has(track.id) && now.selected.size > 1 ? now.songs : [track];
			},
			own: (some, at) =>
				some.every((t) => inList.has(t.id)) ? removeEntries(parts.remove, some, at) : [],
		};
	}, [songs, ids, keyOf, parts, touch, narrow, phone, inPanel, places]);
	useOfferSongs(phone && selection !== undefined && ids.length > 0, inPanel, {
		ids,
		menuExtra: parts.remove
			? (some) =>
					removeEntries(
						parts.remove,
						some,
						some.map((t) => songs.indexOf(t)),
					)
			: undefined,
	});
	// Play and select still use every song, whichever rows are drawn.
	const page = useProgressive(
		songs,
		(t) => t.id,
		parts.pages ? PAGE_SIZE : Number.POSITIVE_INFINITY,
	);
	const keys = useListKeys({
		tracks: songs,
		keyOf,
		selection,
		shownCount: page.shown.length,
		more: page.more,
		loadMore: page.loadMore,
		showUpTo: page.showUpTo,
		canOpen: parts.opens,
	});
	const view: ListView = {
		selection,
		choosing,
		page,
		listbox: { ref: keys.listRef, onFocus: keys.onFocus },
		carried,
		empty,
	};
	return (
		<TrackOrderContext.Provider value={ids}>
			<ListContext.Provider value={list}>
				<ViewContext.Provider value={view}>{children}</ViewContext.Provider>
			</ListContext.Provider>
		</TrackOrderContext.Provider>
	);
}

/** Whether `children` hold a part marked `mark`, inside fragments too. */
function holds(children: ReactNode, mark: Mark): boolean {
	let found = false;
	eachElement(children, (element) => {
		found ||= markOf(element.type) === mark;
	});
	return found;
}

/**
 * The rows: each shows its `children` (the song: `SongList.Cover`, `SongList.Lines`, …), then its
 * tags, then its end: the sync badge, the list's ×, and for a finger the menu's button. Without
 * children a row is the cover and the three lines.
 */
function Rows({ children }: { children?: ReactNode }) {
	const list = useSongList();
	const { selection, choosing, page, listbox, carried, empty } = useListView();
	const { current } = usePlayer();
	const { view } = useDetail();
	const cells = useMemo(
		() =>
			children ?? (
				<>
					<Cover />
					<Lines />
				</>
			),
		[children],
	);
	// Without a cover to lay them over, Play and a finger's tick go to the row's end.
	const covered = useMemo(() => holds(cells, "cover"), [cells]);
	// Sorting, filtering and removing songs slide the rows on screen into their new places, and the
	// last to go makes way for what is said of an empty list.
	const moveRows = useListMotion();
	const none = list.songs.length === 0;
	const open = view?.kind === "song" ? view.trackId : null;
	// A chosen row's menu is for every chosen song.
	const chosen = selection && selection.selected.size > 1 ? selection.songs : undefined;
	return (
		<div className={cn("@container/list", !none && "select-none")}>
			<div ref={moveRows}>
				{none && (empty ?? <EmptyState title="No songs" />)}
				{/* Rows to the edges of the well it is in, on a page and in the side panel alike. */}
				{!none && (
					<div
						ref={listbox.ref}
						{...LIST_GROUP}
						role="listbox"
						aria-multiselectable
						aria-label="Songs"
						tabIndex={-1}
						className={cn("outline-none", ROWS)}
						onFocus={listbox.onFocus}
					>
						{page.shown.map((track, i) => {
							const isSelected = selection?.selected.has(track.id) ?? false;
							return (
								<MemoSongRow
									key={list.keyOf(track, i)}
									track={track}
									index={i}
									covered={covered}
									isSelected={isSelected}
									isCurrent={current?.id === track.id}
									isOpen={open === track.id}
									carried={carried.has(track.id)}
									choosing={choosing}
									menuSongs={isSelected ? chosen : undefined}
								>
									{cells}
								</MemoSongRow>
							);
						})}
					</div>
				)}
			</div>
			{list.parts.pages && <LoadMore more={page.more} onMore={page.loadMore} />}
			{choosing && !list.phone && selection && <SelectionBar selection={selection} />}
		</div>
	);
}

/** One row, as its cells read it. */
interface Row {
	track: Track;
	index: number;
	isCurrent: boolean;
	/** The song is the one the split shows. */
	isOpen: boolean;
	isSelected: boolean;
	/** Its title is a field, being renamed. */
	renaming: boolean;
	endRename: () => void;
	openSong: () => void;
	play: () => void;
}

const RowContext = createContext<Row | null>(null);

function useRow(): Row {
	const row = useContext(RowContext);
	if (row === null) {
		throw new Error("A row's cells go inside <SongList.Rows>");
	}
	return row;
}

const PLAIN_CLICK = { shiftKey: false, metaKey: false, ctrlKey: false } as const;

/**
 * Inline rename of a song's title, from its key on the row or the right-click menu. The list runs
 * the other keys (`useListKeys`).
 */
function useRename(track: Track, list: ListState) {
	const [active, setActive] = useState(false);
	const { edit } = list.parts;
	const start = () =>
		list.narrow
			? askName({
					title: "Rename song",
					initial: track.title,
					parse: nonBlankName,
					onName: (title) => edit?.save(track, "title", title),
				})
			: setActive(true);
	const onKeyDown = (e: KeyboardEvent) => {
		const asked = shortcutFor(e.nativeEvent, "list")?.id === "listRename";
		if (edit !== null && asked && !isTyping(e.target)) {
			e.preventDefault();
			start();
		}
	};
	return { active, start, end: () => setActive(false), onKeyDown };
}

/**
 * What a tap on a row does: choose the song while some are chosen, else play it, or open the
 * player when it is the one playing. Nothing without a finger, as a click chooses the row.
 */
function rowTap(
	track: Track,
	list: ListState,
	{ choosing, isCurrent, onPlay }: { choosing: boolean; isCurrent: boolean; onPlay: () => void },
): (() => void) | undefined {
	if (!list.touch) {
		return undefined;
	}
	if (choosing) {
		return () => list.selection()?.toggle(track.id);
	}
	return isCurrent ? () => setPhonePlayer({ open: true }) : onPlay;
}

/**
 * What a press on a song row does: select it and drag songs onto the sidebar, or while painting,
 * give it the brush's tag (`paint-mode.ts`), lit until the stroke lands.
 */
function useRowPointer(
	track: Track,
	list: ListState,
	{
		isSelected,
		onTap,
		onPlay,
	}: {
		isSelected: boolean;
		/** What a tap does, when the app is used with a finger. */
		onTap: (() => void) | undefined;
		onPlay: () => void;
	},
) {
	const painting = useBrush() !== null && list.parts.paint;
	const inStroke = useInStroke(track.id);
	if (painting) {
		return {
			...paintHandlers(track.id, track.tags),
			onClick: undefined,
			// A press paints while painting, so two quick ones do not also play the song.
			onDoubleClick: undefined,
			className: cn("cursor-crosshair", inStroke && "bg-primary/15"),
		};
	}
	return {
		onClick: onTap ?? ((e: MouseEvent) => list.selection()?.click(track.id, e)),
		// The whole selection goes when the row is in it, else the row alone, selected as it is
		// picked up.
		onPointerDown: list.parts.dragOut
			? (e: ReactPointerEvent<HTMLDivElement>) =>
					startDrag(e, {
						origin: e.currentTarget,
						payload: () => {
							if (!isSelected) {
								list.selection()?.click(track.id, PLAIN_CLICK);
							}
							return songsDrag(isSelected ? list.songsAt(track) : [track]);
						},
					})
			: undefined,
		onPointerEnter: undefined,
		onDoubleClick: onTap ? undefined : onPlay,
		className: undefined,
	};
}

/**
 * What a left swipe on a song's row shows on a phone: Play next with the library's menu, and the
 * list's own way to take the song out of it (a playlist's Remove) when it has one.
 */
function swipeActions(track: Track, index: number, list: ListState): SwipeAction[] {
	const remove = list
		.own([track], [index])
		.find(
			(e): e is MenuAction =>
				typeof e === "object" && e !== null && !("items" in e) && e.destructive === true,
		);
	const actions: SwipeAction[] = [];
	if (list.parts.menu) {
		actions.push({
			label: "Play next",
			icon: <ListStart />,
			tone: "primary",
			onSelect: () => list.playNext([track]),
		});
	}
	if (remove) {
		actions.push({
			label: remove.label,
			short: remove.label.split(" ")[0],
			icon: remove.icon,
			tone: "destructive",
			onSelect: remove.onSelect,
		});
	}
	return actions;
}

/**
 * The menu a right-click (or a long press) opens on a row: the library's song menu for `songs`
 * with `SongList.Menu`, else what the list's own parts add.
 */
function RowMenuFor({
	row,
	list,
	songs,
	choosing,
	onRename,
	children,
}: {
	row: Row;
	list: ListState;
	/** The songs the menu is for: every chosen song on a chosen row, else the row's. */
	songs: readonly Track[];
	choosing: boolean;
	onRename: () => void;
	children: ReactNode;
}) {
	const { track, index } = row;
	const { menu, edit, select } = list.parts;
	if (menu === null) {
		return (
			<RowMenu label={track.title} items={list.own([track], [index])}>
				{children}
			</RowMenu>
		);
	}
	// With a finger, songs are first chosen from a song's menu; then a tap adds or takes away one.
	const choose: MenuEntry = list.touch &&
		select &&
		!choosing && {
			label: "Select songs",
			icon: <ListChecks />,
			onSelect: () => songs[0] && list.selection()?.toggle(songs[0].id),
		};
	return (
		<AddToPlaylistMenu
			tracks={songs}
			label={songs.length === 1 ? track.title : `${songs.length} songs`}
			onRename={edit && songs.length === 1 ? onRename : undefined}
			onPlay={songs.length === 1 ? row.play : undefined}
			extra={[
				...list.own(
					songs,
					songs.map((t) => list.songs.indexOf(t)),
				),
				"separator",
				choose,
			]}
			noGoTo={menu.noGoTo ?? false}
		>
			{children}
		</AddToPlaylistMenu>
	);
}

/**
 * Like a highlighted line in a code listing: chosen rows take a cue tint, and the playing song a
 * cue rule down its left edge. A finger has no hover, so on a phone the row darkens under it.
 */
function rowLook(isSelected: boolean, isCurrent: boolean): string {
	return cn(
		isSelected ? ROW_CHOSEN : ROW_HOVER,
		!isSelected && "max-sm:pointer-coarse:active:bg-muted/50",
		(isCurrent || isSelected) && ROW_RULE,
	);
}

/** The ring round the row with the list's cursor (`CURSOR_ATTRIBUTE`), while the focus is not on it. */
const CURSOR_RING =
	"data-[cursor]:not-focus:ring-1 data-[cursor]:not-focus:ring-ring/35 data-[cursor]:not-focus:ring-inset";

interface RowProps {
	track: Track;
	index: number;
	/** The row has a cover, which carries Play and a finger's tick. */
	covered: boolean;
	isSelected: boolean;
	isCurrent: boolean;
	isOpen: boolean;
	carried: boolean;
	choosing: boolean;
	/** Every chosen song, on a chosen row while more than one is chosen. */
	menuSongs: readonly Track[] | undefined;
	children: ReactNode;
}

/** Said by nothing: the line between the rows shows where the songs go. */
const QUIET_MOVE = { accepts: true, verb: "" } as const;

/**
 * A row as a place to drop the list's own songs beside, when the list is reordered by hand: a
 * line on the side they would go. Songs from elsewhere, and an album, are not its to take.
 */
function reorderZone(track: Track, list: ListState): DropZone {
	const reorder = list.parts.reorder;
	if (reorder === null) {
		return {};
	}
	const own = (payload: DragPayload) =>
		payload.type === "songs" &&
		payload.albumKey === null &&
		payload.tracks.every((t) => list.ids.includes(t.id))
			? payload.tracks
			: null;
	return {
		aim: (payload, down) => {
			const moved = own(payload);
			if (moved === null) {
				return null;
			}
			return moved.some((t) => t.id === track.id)
				? "hold"
				: { side: down < 0.5 ? "before" : "after", mark: "line", verdict: QUIET_MOVE };
		},
		drop: (payload, side) => {
			const moved = own(payload);
			if (moved !== null && side !== "into") {
				const going = new Set(moved.map((t) => t.id));
				const after = placeAfter(list.ids, going, track.id, side);
				reorder.onMove(
					// As the list has them, whatever order they were chosen in.
					list.songs.filter((t) => going.has(t.id)),
					list.songs.find((t) => t.id === after) ?? null,
				);
			}
			return "origin";
		},
	};
}

/**
 * One song's row. It is told what changes as songs are chosen and played, so choosing a song draws
 * the rows it changes and not the whole list.
 */
function SongRow({
	track,
	index,
	covered,
	isSelected,
	isCurrent,
	isOpen,
	carried,
	choosing,
	menuSongs,
	children,
}: RowProps) {
	const list = useSongList();
	const { edit } = list.parts;
	const rename = useRename(track, list);
	const play = () => list.play(index);
	const onTap = rowTap(track, list, { choosing, isCurrent, onPlay: play });
	const pointer = useRowPointer(track, list, { isSelected, onTap, onPlay: play });
	const zoneRef = useDropZone(reorderZone(track, list));
	const row: Row = {
		track,
		index,
		isCurrent,
		isOpen,
		isSelected,
		renaming: rename.active,
		endRename: rename.end,
		openSong: () => list.openSong(track),
		play,
	};
	return (
		<RowMenuFor
			row={row}
			list={list}
			songs={menuSongs ?? [track]}
			choosing={choosing}
			onRename={rename.start}
		>
			<SwipeActions actions={list.phone ? swipeActions(track, index, list) : []} locked={choosing}>
				<div
					ref={zoneRef}
					role="option"
					aria-selected={isSelected}
					tabIndex={0}
					data-carried={carried}
					{...{ [ROW_KEY_ATTRIBUTE]: list.keyOf(track, index) }}
					{...tourTarget("song-row")}
					{...{ [GROW_CELL_ATTRIBUTE]: "", [GROW_OPENER_ATTRIBUTE]: "" }}
					className={cn(
						PAGE_SIDES,
						"group grid min-h-16 cursor-default items-center gap-3 py-1.5 text-sm outline-none transition-[color,background-color,opacity] duration-150 focus-visible:ring-1 focus-visible:ring-ring/70 focus-visible:ring-inset",
						// The list's cursor, while the focus is elsewhere (the side panel, a menu).
						CURSOR_RING,
						// The song, its tags when there is room, then its end.
						"grid-cols-[minmax(0,1fr)_auto]",
						!list.inPanel && "@2xl/list:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)_auto]",
						// Rows out of view skip layout and paint, so a long list opens and scrolls without
						// drawing hundreds of rows nobody sees. Sized like a drawn row (padding aside), so a
						// row coming into view keeps its height: two lines on a phone, three elsewhere.
						"[content-visibility:auto] [contain-intrinsic-size:auto_4rem] max-sm:pointer-coarse:[contain-intrinsic-size:auto_3.25rem]",
						rowLook(isSelected, isCurrent),
						pointer.className,
					)}
					onClick={pointer.onClick}
					onPointerDown={pointer.onPointerDown}
					onPointerEnter={pointer.onPointerEnter}
					onDoubleClick={pointer.onDoubleClick}
					onKeyDown={rename.onKeyDown}
				>
					<RowContext.Provider value={row}>
						<Song song={track}>
							<div className="flex min-w-0 items-center gap-3">{children}</div>
							{!list.inPanel && (
								<div className="hidden min-w-0 @2xl/list:block">
									<Song.TagLinks onRemove={edit ? (tag) => edit.untag(track, tag) : undefined} />
								</div>
							)}
							<RowEnd covered={covered} />
						</Song>
					</RowContext.Provider>
				</div>
			</SwipeActions>
		</RowMenuFor>
	);
}

/** `SongRow`, drawn again only when what it is told changes. */
const MemoSongRow = memo(SongRow);

const stop = (e: MouseEvent) => e.stopPropagation();

function PlayButton({
	onArt = false,
}: {
	/**
	 * Laid over the song's cover: hidden until the row is hovered or focused, and kept showing, on
	 * a darkened cover, for the song that is playing.
	 */
	onArt?: boolean;
}) {
	const player = usePlayer();
	const { track, isCurrent, play } = useRow();
	const pausing = isCurrent && player.playing;
	const Icon = pausing ? Pause : Play;
	return (
		<button
			type="button"
			aria-label={pausing ? `Pause ${track.title}` : `Play ${track.title}`}
			className={
				onArt
					? cn(
							"absolute inset-0 grid place-items-center rounded-md bg-black/50 text-white outline-none transition-opacity focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-ring [&_svg]:fill-current",
							isCurrent
								? "text-primary"
								: "opacity-0 hover:bg-black/60 group-hover:opacity-100 group-focus-visible:opacity-100",
						)
					: cn(
							"flex size-8 items-center justify-center rounded-full text-muted-foreground hover:text-foreground",
							isCurrent
								? "text-primary"
								: "opacity-0 focus-visible:opacity-100 group-hover:opacity-100",
						)
			}
			onClick={(e) => {
				e.stopPropagation();
				if (isCurrent) {
					player.toggle();
				} else {
					play();
				}
			}}
			onDoubleClick={stop}
		>
			<Icon className={onArt ? "size-5" : "size-4"} />
		</button>
	);
}

/** Over a song's cover, for a finger: a tick on a chosen song, moving bars on the playing one. */
function ArtMark() {
	const { playing } = usePlayer();
	const { isSelected: chosen, isCurrent: current } = useRow();
	if (!(chosen || current)) {
		return null;
	}
	return (
		<span
			aria-hidden="true"
			className={cn(
				"absolute inset-0 grid place-items-center rounded-md text-white",
				chosen ? "fade-in-0 animate-in bg-primary/75 motion-pop" : "bg-black/50",
			)}
		>
			{chosen ? (
				<Check className="size-5" strokeWidth={3} />
			) : (
				<BeatLoader className={cn("h-4", !playing && "[&>i]:[animation-play-state:paused]")} />
			)}
		</span>
	);
}

/** The song's cover, carrying Play for a pointer, and a finger's tick and playing mark. */
function Cover() {
	const { touch } = useSongList();
	return (
		<div className="relative size-12 shrink-0">
			<span className="block" {...{ [GROW_FROM_ATTRIBUTE]: "" }}>
				<Song.Cover />
			</span>
			{touch ? <ArtMark /> : <PlayButton onArt />}
		</div>
	);
}

Cover.mark = "cover";

/** The song's place in the order the list is of (a playlist's), whichever way it is sorted. */
function SongNumber({ of }: { of: (song: Track) => number | undefined }) {
	const place = of(useRow().track);
	return place === undefined ? null : <Song.Number index={place} />;
}

/** The song's lines in the room left in its row; without children its title, credit and figures. */
function Lines({ children }: { children?: ReactNode }) {
	return (
		<Song.Names>
			{children ?? (
				<>
					<Title />
					<Credit />
					<Facts />
				</>
			)}
		</Song.Names>
	);
}

/**
 * The song's title, and a mark when it is streamed: a field while it is renamed, a link to the
 * song where the list opens songs and a pointer is used.
 */
function Title() {
	const { touch, parts } = useSongList();
	const row = useRow();
	const { track } = row;
	let title: ReactNode = track.title;
	if (row.renaming) {
		title = (
			<InlineInput
				initial={track.title}
				label="Title"
				parse={(v) => (v.trim() === "" ? null : v.trim())}
				onCommit={(v) => {
					row.endRename();
					parts.edit?.save(track, "title", v);
				}}
				onCancel={row.endRename}
			/>
		);
	} else if (parts.opens && !touch) {
		title = (
			<button
				type="button"
				className="max-w-full truncate text-left hover:underline"
				{...{ [GROW_OPENER_ATTRIBUTE]: "" }}
				{...tourTarget("song-title")}
				onClick={(e) => {
					e.stopPropagation();
					row.openSong();
				}}
			>
				{track.title}
			</button>
		);
	}
	return (
		<div
			className={cn(
				"flex min-w-0 items-center gap-1.5 text-sm",
				(row.isCurrent || row.isOpen) && "font-medium text-primary-ink",
			)}
		>
			<Song.Title>{title}</Song.Title>
			<Song.Kept />
		</div>
	);
}

/**
 * Who the song is by and what it is on: each a link for a pointer, plain names for a finger,
 * whose tap goes to the row. `without="artist"` on the artist's own card.
 */
function Credit({ without }: { without?: "artist" }) {
	const { touch } = useSongList();
	const { track } = useRow();
	const artist = without !== "artist" && track.artist !== "";
	const album = track.album !== "";
	if (!(artist || album)) {
		return null;
	}
	if (touch) {
		const names = [artist && listNames(track.artist), album && track.album].filter(Boolean);
		return <div className="mt-0.5 truncate text-muted-foreground text-xs">{names.join(" · ")}</div>;
	}
	if (artist) {
		return <Song.Credit links className="mt-0.5" />;
	}
	return (
		<div className="mt-0.5 flex min-w-0 items-center gap-2 text-muted-foreground text-xs">
			<Song.Album />
		</div>
	);
}

const CAMELOT = Array.from({ length: 24 }, (_, i) => `${(i >> 1) + 1}${i % 2 === 0 ? "A" : "B"}`);

/** A typed key as its Camelot code, so "Am" and "8A" count as the same value. */
const parseKey = (raw: string): string | null => {
	if (raw.trim() === "") {
		return "";
	}
	const key = normalizeKey(raw);
	return key === null ? null : (camelot(key) ?? key);
};

/** A song's BPM or key as shown in its cell, and the hover text explaining it. */
function shown(track: Track, field: "bpm" | "key"): { value: string; hint: string } {
	const missing = track.analyzed ? "not detected" : "not analyzed yet";
	if (field === "bpm") {
		const value = track.bpm === null ? "" : formatBpm(track.bpm);
		return { value, hint: value === "" ? `BPM ${missing}` : `${value} BPM` };
	}
	if (track.key === null) {
		return { value: "", hint: `Key ${missing}` };
	}
	return { value: camelot(track.key) ?? track.key, hint: keyName(track.key) ?? track.key };
}

/**
 * What says which figure a cell holds: the BPM's icon, in the accent colour once set by hand
 * (re-analysis keeps such values). A key on its chip needs no icon, so it shows one only when set
 * by hand.
 */
function FieldIcon({ field, edited }: { field: "bpm" | "key"; edited: boolean }) {
	if (field === "key" && !edited) {
		return null;
	}
	const Icon = field === "bpm" ? Activity : KeyRound;
	return (
		<Icon
			aria-hidden="true"
			className={cn("size-3 shrink-0", edited ? "text-primary" : "opacity-60")}
		/>
	);
}

/**
 * Tempo and key as DJs read them: "128" in mono and the Camelot code on a key chip, with the full
 * key name and where the value came from on hover. Edited in place with `onEdit`.
 */
function FieldCell({
	track,
	field,
	onEdit,
}: {
	track: Track;
	field: "bpm" | "key";
	onEdit: ((value: string) => void) | undefined;
}) {
	const { value, hint: base } = shown(track, field);
	const edited = track.edited[field];
	const hint = edited ? `${base}, set by you` : base;
	// The chip lets the pointer through, so the hover text is the cell's, not only the key's name.
	const chip =
		field === "key" && track.key !== null ? (
			<KeyChip musicalKey={track.key} className="pointer-events-none align-middle" />
		) : undefined;
	if (!onEdit) {
		return (
			<span
				data-hint={hint}
				className={cn("flex items-center gap-1", value === "" && "opacity-50")}
			>
				<FieldIcon field={field} edited={edited} />
				{chip ?? <span className={FIGURE}>{value || "–"}</span>}
			</span>
		);
	}
	const bpm = field === "bpm";
	return (
		<span className="flex min-w-0 items-center gap-0.5">
			<FieldIcon field={field} edited={edited} />
			<InlineEdit
				value={value}
				display={chip}
				hint={`${hint}. Click to edit`}
				label={bpm ? "BPM" : "Key"}
				inputMode={bpm ? "numeric" : "text"}
				parse={bpm ? parseBpm : parseKey}
				suggestions={bpm ? undefined : CAMELOT}
				onCommit={onEdit}
				className={cn("mx-0 h-5 w-auto min-w-6 px-1 text-xs", bpm && FIGURE)}
			/>
		</span>
	);
}

/**
 * How long the song plays, its BPM and its key, edited in place where the list edits songs and a
 * pointer is used. On a phone BPM and key go to the row's end instead.
 */
function Facts() {
	const { touch, parts } = useSongList();
	const { track } = useRow();
	const save = touch ? undefined : parts.edit?.save;
	const editOf = (field: "bpm" | "key") => save && ((value: string) => save(track, field, value));
	return (
		<div className="mt-0.5 flex h-5 items-center gap-3 text-muted-foreground text-xs tabular-nums max-sm:pointer-coarse:hidden">
			<Song.Length />
			<FieldCell track={track} field="bpm" onEdit={editOf("bpm")} />
			<FieldCell track={track} field="key" onEdit={editOf("key")} />
		</div>
	);
}

/** Takes the row's song out of what the list is of; shown on hover or focus, so a long list is not a column of them. */
function RemoveButton({ remove }: { remove: RemoveProps }) {
	const { track, index } = useRow();
	if (remove.button) {
		return remove.button(track, index);
	}
	return (
		<Button
			variant="ghost"
			size="icon-sm"
			aria-label={`Remove ${track.title} from ${remove.from}`}
			data-hint={`Remove from ${remove.from}`}
			className="text-muted-foreground opacity-0 hover:text-destructive focus-visible:opacity-100 group-hover:opacity-100"
			onClick={(e) => {
				e.stopPropagation();
				remove.onRemove([track], [index]);
			}}
		>
			<X />
		</Button>
	);
}

/**
 * A row's end: how far the song is synced, Play when there is no cover for it, and the list's ×;
 * for a finger, the button of the row's menu, and on a phone BPM over key.
 */
function RowEnd({ covered }: { covered: boolean }) {
	const list = useSongList();
	const row = useRow();
	const { parts } = list;
	if (list.touch) {
		const empty = parts.menu === null && list.own([row.track], [row.index]).length === 0;
		const more = empty ? null : (
			<MoreButton
				label={`More for ${row.track.title}`}
				className="-mr-2 size-11 text-muted-foreground"
			/>
		);
		if (!list.phone) {
			return more;
		}
		return (
			<div className="flex items-center gap-3">
				{row.isSelected && !covered && (
					<Check
						aria-hidden="true"
						className="fade-in-0 size-5 animate-in text-primary motion-pop"
						strokeWidth={3}
					/>
				)}
				<Song.Figures className="flex-col items-end gap-1 text-xs">
					<Song.Bpm />
					<Song.Key />
				</Song.Figures>
				{/* A long press opens the menu; the button stays for screen readers and keys. */}
				<span className="sr-only">{more}</span>
			</div>
		);
	}
	return (
		<div className="flex items-center gap-2">
			{parts.sync && <SyncBadge state={syncState([row.track], list.places)} />}
			{!covered && row.isCurrent && <PlayButton />}
			{parts.remove && <RemoveButton remove={parts.remove} />}
		</div>
	);
}

/**
 * What can be done to the songs chosen with a finger, at the foot of the list while there are any.
 * A phone has one for the whole tab instead (`phone/selection-bar.tsx`).
 */
function SelectionBar({ selection }: { selection: TrackSelection }) {
	const list = useSongList();
	const { songs, selectAll, clear } = selection;
	const label = `${songs.length} ${songs.length === 1 ? "song" : "songs"}`;
	return (
		<div className="card-surface sticky bottom-2 z-20 mt-2 flex items-center gap-1 p-1 pl-4 text-sm">
			<span className="min-w-0 flex-1 truncate font-medium tabular-nums">{label}</span>
			<Button variant="ghost" className="h-11" onClick={selectAll}>
				All
			</Button>
			<AddToPlaylistMenu
				tracks={songs}
				label={label}
				extra={removeEntries(
					list.parts.remove,
					songs,
					songs.map((t) => list.songs.indexOf(t)),
				)}
				onDone={clear}
			>
				<MoreButton label={`More for ${label}`} />
			</AddToPlaylistMenu>
			<Button variant="ghost" className="h-11 text-primary" onClick={clear}>
				Done
			</Button>
		</div>
	);
}

/** A song sort as `useSongSort` keeps it. */
interface SortState {
	sort: ListSort<SongSort>;
	setSort: (sort: ListSort<SongSort>) => void;
	options: readonly SortOption<SongSort>[];
}

/**
 * The sort menu of a list whose page has no header for it (a card): in the panel's top bar, else
 * above the songs. Nothing with fewer than two songs. The songs come sorted by `by`.
 */
function Sort({ by }: { by: SortState }) {
	const { songs } = useSongList();
	const inPanel = useHasPanelBar();
	if (songs.length < 2) {
		return null;
	}
	const menu = <SortMenu options={by.options} value={by.sort} onChange={by.setSort} />;
	return inPanel ? (
		<PanelBarActions>{menu}</PanelBarActions>
	) : (
		<div className="flex justify-end">{menu}</div>
	);
}

/** In the status bar: how many songs, how long they play, and how many are chosen. */
function Status() {
	const { songs } = useSongList();
	const { selection } = useListView();
	if (songs.length === 0) {
		return null;
	}
	const seconds = songs.reduce((n, t) => n + (t.durationMs ?? 0), 0) / 1000;
	return (
		<StatusBar>
			<Stat label="Songs" value={songs.length} />
			<Stat label="Duration" value={duration(seconds)} />
			{selection && selection.selected.size > 0 && (
				<Stat label="Selected" value={selection.selected.size} />
			)}
		</StatusBar>
	);
}

SongList.Select = Select;
SongList.DragOut = DragOut;
SongList.Paint = Paint;
SongList.Opens = Opens;
SongList.Sync = Sync;
SongList.Pages = Pages;
SongList.Menu = Menu;
SongList.Edit = Edit;
SongList.Remove = Remove;
SongList.Reorder = Reorder;
SongList.Sort = Sort;
SongList.Status = Status;
SongList.Rows = Rows;
SongList.Cover = Cover;
SongList.Number = SongNumber;
SongList.Lines = Lines;
SongList.Title = Title;
SongList.Credit = Credit;
SongList.Facts = Facts;
