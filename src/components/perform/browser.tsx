import { ArrowDown, ArrowUp } from "lucide-react";
import {
	type KeyboardEvent,
	type ReactNode,
	useEffect,
	useLayoutEffect,
	useRef,
	useState,
} from "react";
import { KeyChip } from "#/components/vinyl/key-chip.tsx";
import type { DeckId, Track } from "#/lib/api.ts";
import { clock } from "#/lib/format.ts";
import {
	type BrowseCursor,
	type BrowseKey,
	type BrowseList,
	browseKey,
	highlightedSong,
	keyedCursor,
	pressRow,
	switchPane,
} from "#/lib/perform-browse.ts";
import type { Sort, SortKey } from "#/lib/track-fields.ts";
import { cn } from "#/lib/utils.ts";
import { FIGURE } from "#/lib/vinyl.ts";

/** A song row's height in pixels: the list draws only the rows in view, placed by it. */
const ROW = 28;
/** Rows drawn beyond the view at each end, so a quick scroll shows no gap. */
const OVERSCAN = 8;

const COLUMNS: readonly { key: SortKey; label: string; className: string }[] = [
	{ key: "title", label: "Title", className: "" },
	{ key: "artist", label: "Artist", className: "" },
	{ key: "bpm", label: "BPM", className: "justify-end" },
	{ key: "key", label: "Key", className: "justify-center" },
	{ key: "duration", label: "Time", className: "justify-end" },
];
const SONG_GRID = "grid grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)_3.25rem_3.25rem_3.25rem_3.5rem]";

/** The next sort after pressing a column: on it, then the other way, then back to the list's order. */
function nextSort(sort: Sort | null, key: SortKey): Sort | null {
	if (sort?.key !== key) {
		return { key, desc: false };
	}
	return sort.desc ? null : { key, desc: true };
}

/**
 * The browser under the decks: the lists on the left, the open list's songs on the right, one
 * highlight between them. The controller's browse knob, the arrow keys and the pointer all move
 * it; LOAD, the keys 1 and 2, a double-click or a row's deck buttons put the song on a deck.
 */
export function PerformBrowser({
	lists,
	songs,
	cursor,
	onCursor,
	onPage,
	onLoad,
	onLoadHere,
	onDeck,
	sort,
	onSort,
	className,
	paneRefs,
}: {
	lists: readonly BrowseList[];
	/** The open list's songs, as shown (sorted). */
	songs: readonly Track[];
	cursor: BrowseCursor;
	onCursor: (cursor: BrowseCursor) => void;
	/** How many song rows a screenful is, for a fast turn of the browse knob. */
	onPage: (rows: number) => void;
	onLoad: (deck: DeckId, track: Track) => void;
	/** A double-click: the song goes on whichever deck takes it. */
	onLoadHere: (track: Track) => void;
	/** Which song is on each deck, to mark its row. */
	onDeck: readonly [number | null, number | null];
	/** How the songs are ordered; null for the list's own order. */
	sort: Sort | null;
	onSort: (sort: Sort | null) => void;
	className?: string;
	paneRefs: {
		lists: React.RefObject<HTMLDivElement | null>;
		songs: React.RefObject<HTMLDivElement | null>;
	};
}) {
	const song = highlightedSong(cursor, songs);
	/** Does what `key` asks; false when it asks nothing here, to leave the key to the app. */
	const act = (key: BrowseKey): boolean => {
		const sizes = { lists: lists.length, songs: songs.length, page: pageRows(paneRefs.songs) };
		const next = keyedCursor(cursor, key, sizes);
		if (next !== cursor) {
			onCursor(next);
			return true;
		}
		if (song && key.kind === "load") {
			onLoad(key.deck, song);
		} else if (song && key.kind === "enter") {
			onLoadHere(song);
		}
		// An arrow at the end of a list stays with it, so the page does not scroll instead.
		return key.kind !== "pane";
	};
	const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
		const key = browseKey(e);
		if (key !== null && act(key)) {
			e.preventDefault();
			e.stopPropagation();
		}
	};
	return (
		// biome-ignore lint/a11y/noStaticElementInteractions: the keys of both lists, each a listbox
		<div onKeyDown={onKeyDown} className={cn("flex min-h-0 border-hairline border-t", className)}>
			<ListsPane lists={lists} cursor={cursor} onCursor={onCursor} paneRef={paneRefs.lists} />
			<SongsPane
				songs={songs}
				cursor={cursor}
				onCursor={onCursor}
				onPage={onPage}
				onLoad={onLoad}
				onLoadHere={onLoadHere}
				onDeck={onDeck}
				sort={sort}
				onSort={onSort}
				paneRef={paneRefs.songs}
			/>
		</div>
	);
}

/** How many song rows the songs pane shows at once. */
function pageRows(pane: React.RefObject<HTMLDivElement | null>): number {
	return Math.max(1, Math.floor((pane.current?.clientHeight ?? ROW * 10) / ROW) - 1);
}

const LIST_GROUPS: Record<BrowseList["kind"], string | null> = {
	library: null,
	playlist: "Playlists",
	smart: "Smart playlists",
	tag: "Tags",
};

function ListsPane({
	lists,
	cursor,
	onCursor,
	paneRef,
}: {
	lists: readonly BrowseList[];
	cursor: BrowseCursor;
	onCursor: (cursor: BrowseCursor) => void;
	paneRef: React.RefObject<HTMLDivElement | null>;
}) {
	const active = cursor.pane === "lists";
	const open = lists[cursor.list];
	useLayoutEffect(() => {
		paneRef.current
			?.querySelector(`[data-index="${cursor.list}"]`)
			?.scrollIntoView({ block: "nearest" });
	}, [cursor.list, paneRef]);
	const rows: ReactNode[] = [];
	lists.forEach((list, index) => {
		const group = LIST_GROUPS[list.kind];
		if (group !== null && lists[index - 1]?.kind !== list.kind) {
			rows.push(
				<div
					key={`group:${list.kind}`}
					role="presentation"
					className="px-3 pt-3 pb-1 font-medium text-2xs text-muted-foreground uppercase tracking-wide"
				>
					{group}
				</div>,
			);
		}
		const chosen = index === cursor.list;
		rows.push(
			<div
				key={list.key}
				id={`perform-list-${index}`}
				role="option"
				aria-selected={chosen}
				data-index={index}
				tabIndex={-1}
				onPointerDown={() => onCursor(pressRow(cursor, "lists", index))}
				className={cn(
					"flex h-7 cursor-default items-center truncate rounded-md px-3 text-sm",
					chosen
						? active
							? "bg-primary/15 text-foreground shadow-[inset_2px_0_0_0_var(--primary)]"
							: "bg-muted text-foreground"
						: "text-muted-foreground hover:bg-muted/50 hover:text-foreground",
				)}
				style={list.kind === "tag" ? { paddingLeft: `${0.75 + list.depth * 0.75}rem` } : undefined}
			>
				<span className="truncate">{list.name}</span>
			</div>,
		);
	});
	return (
		<div
			ref={paneRef}
			role="listbox"
			aria-label="Lists"
			aria-activedescendant={open ? `perform-list-${cursor.list}` : undefined}
			tabIndex={active ? 0 : -1}
			onFocus={() => !active && onCursor(switchPane(cursor))}
			className="w-56 shrink-0 overflow-y-auto overscroll-contain border-hairline border-r p-1 outline-none"
		>
			{rows}
		</div>
	);
}

function SongsPane({
	songs,
	cursor,
	onCursor,
	onPage,
	onLoad,
	onLoadHere,
	onDeck,
	sort,
	onSort,
	paneRef,
}: {
	songs: readonly Track[];
	cursor: BrowseCursor;
	onCursor: (cursor: BrowseCursor) => void;
	onPage: (rows: number) => void;
	onLoad: (deck: DeckId, track: Track) => void;
	onLoadHere: (track: Track) => void;
	onDeck: readonly [number | null, number | null];
	sort: Sort | null;
	onSort: (sort: Sort | null) => void;
	paneRef: React.RefObject<HTMLDivElement | null>;
}) {
	const active = cursor.pane === "songs";
	const [view, setView] = useState({ top: 0, height: 0 });
	const latestPage = useRef(onPage);
	latestPage.current = onPage;
	useEffect(() => {
		const pane = paneRef.current;
		if (!pane) {
			return;
		}
		const measure = () => {
			setView({ top: pane.scrollTop, height: pane.clientHeight });
			latestPage.current(pageRows(paneRef));
		};
		measure();
		const observer = new ResizeObserver(measure);
		observer.observe(pane);
		return () => observer.disconnect();
	}, [paneRef]);
	// The highlighted row is kept in view as it moves or the pane changes size, by scrolling just
	// enough. A pane not yet laid out (shorter than a row) is left alone.
	useLayoutEffect(() => {
		const pane = paneRef.current;
		if (!pane || view.height < ROW) {
			return;
		}
		const top = cursor.song * ROW;
		if (top < pane.scrollTop) {
			pane.scrollTop = top;
		} else if (top + ROW > pane.scrollTop + view.height) {
			pane.scrollTop = top + ROW - view.height;
		}
	}, [cursor.song, view.height, paneRef]);
	const first = Math.max(0, Math.floor(view.top / ROW) - OVERSCAN);
	const last = Math.min(songs.length, Math.ceil((view.top + view.height) / ROW) + OVERSCAN);
	const highlighted = songs[cursor.song];
	return (
		<div className="flex min-w-0 flex-1 flex-col">
			<SongHeader sort={sort} onSort={onSort} />
			<div
				ref={paneRef}
				role="listbox"
				aria-label="Songs"
				aria-activedescendant={highlighted ? `perform-song-${highlighted.id}` : undefined}
				tabIndex={active ? 0 : -1}
				onFocus={() => !active && onCursor(switchPane(cursor))}
				onScroll={(e) =>
					setView({ top: e.currentTarget.scrollTop, height: e.currentTarget.clientHeight })
				}
				className="relative min-h-0 flex-1 overflow-y-auto overscroll-contain outline-none"
			>
				<div className="relative" style={{ height: songs.length * ROW }}>
					{songs.length > 0 && (
						<div
							aria-hidden="true"
							className={cn(
								"pointer-events-none absolute inset-x-0 top-0 transition-transform duration-150 motion-travel motion-reduce:transition-none",
								active ? "bg-primary/15 shadow-[inset_2px_0_0_0_var(--primary)]" : "bg-muted",
							)}
							style={{ height: ROW, transform: `translateY(${cursor.song * ROW}px)` }}
						/>
					)}
					{songs.slice(first, last).map((track, offset) => (
						<SongRow
							key={track.id}
							track={track}
							index={first + offset}
							chosen={first + offset === cursor.song}
							on={onDeck[0] === track.id ? "1" : onDeck[1] === track.id ? "2" : null}
							onPress={() => onCursor(pressRow(cursor, "songs", first + offset))}
							onLoad={onLoad}
							onLoadHere={onLoadHere}
						/>
					))}
				</div>
			</div>
		</div>
	);
}

/** The songs' column headings; pressing one sorts by it. */
function SongHeader({ sort, onSort }: { sort: Sort | null; onSort: (sort: Sort | null) => void }) {
	return (
		<div
			role="presentation"
			className={cn(
				SONG_GRID,
				"h-7 shrink-0 items-center gap-2 border-hairline border-b px-3 text-2xs text-muted-foreground",
			)}
		>
			{COLUMNS.map((column) => (
				<button
					key={column.key}
					type="button"
					aria-label={`Sort by ${column.label}`}
					aria-pressed={sort?.key === column.key}
					onClick={() => onSort(nextSort(sort, column.key))}
					className={cn(
						"flex items-center gap-0.5 font-medium uppercase tracking-wide outline-none hover:text-foreground focus-visible:text-foreground [&_svg]:size-3",
						sort?.key === column.key && "text-foreground",
						column.className,
					)}
				>
					{column.label}
					{sort?.key === column.key && (sort.desc ? <ArrowDown /> : <ArrowUp />)}
				</button>
			))}
		</div>
	);
}

function SongRow({
	track,
	index,
	chosen,
	on,
	onPress,
	onLoad,
	onLoadHere,
}: {
	track: Track;
	index: number;
	chosen: boolean;
	/** The deck this song is on. */
	on: "1" | "2" | null;
	onPress: () => void;
	onLoad: (deck: DeckId, track: Track) => void;
	onLoadHere: (track: Track) => void;
}) {
	return (
		<div
			id={`perform-song-${track.id}`}
			role="option"
			aria-selected={chosen}
			tabIndex={-1}
			onPointerDown={(e) => {
				if (!(e.target instanceof Element && e.target.closest("button"))) {
					onPress();
				}
			}}
			onDoubleClick={(e) => {
				if (!(e.target instanceof Element && e.target.closest("button"))) {
					onLoadHere(track);
				}
			}}
			className="group absolute inset-x-0 top-0 cursor-default"
			style={{ height: ROW, transform: `translateY(${index * ROW}px)` }}
		>
			<div
				className={cn(
					SONG_GRID,
					"h-full items-center gap-2 px-3 text-sm",
					!chosen && "hover:bg-muted/40",
				)}
			>
				<span className="flex min-w-0 items-center gap-1.5">
					{on && (
						<span className="grid size-4 shrink-0 place-items-center rounded-sm bg-primary/20 font-semibold text-[0.625rem] text-primary">
							{on}
						</span>
					)}
					<span className="truncate">{track.title}</span>
				</span>
				<span className="truncate text-muted-foreground">{track.artist}</span>
				<span className={cn(FIGURE, "text-right text-muted-foreground")}>
					{track.bpm === null ? "–" : track.bpm.toFixed(track.bpm % 1 === 0 ? 0 : 1)}
				</span>
				<span className="text-center">
					{track.key ? (
						<KeyChip musicalKey={track.key} />
					) : (
						<span className="text-muted-foreground">–</span>
					)}
				</span>
				<span className={cn(FIGURE, "text-right text-muted-foreground")}>
					{track.durationMs === null ? "–" : clock(track.durationMs / 1000)}
				</span>
				<span
					className={cn(
						"flex justify-end gap-1 opacity-0 transition-opacity focus-within:opacity-100 group-hover:opacity-100",
						chosen && "opacity-100",
					)}
				>
					{(["one", "two"] as const).map((deck) => (
						<button
							key={deck}
							type="button"
							tabIndex={-1}
							aria-label={`Load to deck ${deck === "one" ? 1 : 2}`}
							data-hint={`Load to deck ${deck === "one" ? 1 : 2} (${deck === "one" ? 1 : 2})`}
							onClick={() => onLoad(deck, track)}
							className="grid h-5 w-5 place-items-center rounded-sm bg-foreground/10 font-semibold text-2xs text-muted-foreground outline-none hover:bg-primary hover:text-primary-foreground focus-visible:ring-2 focus-visible:ring-ring/60"
						>
							{deck === "one" ? 1 : 2}
						</button>
					))}
				</span>
			</div>
		</div>
	);
}
