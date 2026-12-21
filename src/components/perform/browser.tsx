import { ArrowDown, ArrowUp, ArrowUpLeft, ArrowUpRight } from "lucide-react";
import { type KeyboardEvent, useEffect, useLayoutEffect, useRef, useState } from "react";
import { EmptyState } from "#/components/page.tsx";
import { KeyChip } from "#/components/vinyl/key-chip.tsx";
import type { DeckId, Track } from "#/lib/api.ts";
import { clock } from "#/lib/format.ts";
import { reducedMotion } from "#/lib/motion.ts";
import { PAGE_SIDES, ROW_CHOSEN, ROW_HOVER, ROW_RULE } from "#/lib/page-layout.ts";
import {
	BROWSE_GLIDE,
	type BrowseCursor,
	type BrowseKey,
	browseKey,
	highlightedSong,
	keyedCursor,
	pressSong,
} from "#/lib/perform-browse.ts";
import type { Sort, SortKey } from "#/lib/track-fields.ts";
import { cn } from "#/lib/utils.ts";
import { FIGURE } from "#/lib/vinyl.ts";

/** A song row's height in pixels: the list draws only the rows in view, placed by it. */
const ROW = 32;
/** Rows drawn beyond the view at each end, so a quick scroll shows no gap. */
const OVERSCAN = 8;

/** A song just loaded onto a deck. */
export interface Landed {
	deck: DeckId;
	song: number;
}

/** The decks, each with the arrow its load key points up to it with: deck 1 is up and left. */
const DECKS: readonly { deck: DeckId; number: 1 | 2; toward: typeof ArrowUpLeft }[] = [
	{ deck: "one", number: 1, toward: ArrowUpLeft },
	{ deck: "two", number: 2, toward: ArrowUpRight },
];

const COLUMNS: readonly { key: SortKey; label: string; figure: boolean }[] = [
	{ key: "title", label: "Title", figure: false },
	{ key: "artist", label: "Artist", figure: false },
	{ key: "bpm", label: "BPM", figure: true },
	{ key: "key", label: "Key", figure: true },
	{ key: "duration", label: "Time", figure: true },
];
const SONG_GRID =
	"grid grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)_3.5rem_3.5rem_3.5rem_4.5rem] gap-3";

/** The next sort after pressing a column: on it, then the other way, then back to the list's order. */
function nextSort(sort: Sort | null, key: SortKey): Sort | null {
	if (sort?.key !== key) {
		return { key, desc: false };
	}
	return sort.desc ? null : { key, desc: true };
}

/**
 * The open list's songs under the decks, with the one highlight Perform has: on a song here, or
 * in the lists, which the sidebar shows. The controller's browse knob, the arrow keys and the
 * pointer move it; LOAD, the keys 1 and 2, a double-click or a row's deck buttons put the song on
 * a deck.
 */
export function PerformBrowser({
	songs,
	cursor,
	lists,
	onMove,
	onPage,
	onLoad,
	onLoadHere,
	onDeck,
	landed,
	onLandedShown,
	sort,
	onSort,
	className,
	listRef,
}: {
	/** The open list's songs, as shown (sorted). */
	songs: readonly Track[];
	cursor: BrowseCursor;
	/** How many lists the highlight moves through while in the lists. */
	lists: number;
	/** Moves the highlight by `step`; false when it does not move. */
	onMove: (step: (cursor: BrowseCursor) => BrowseCursor) => boolean;
	/** How many song rows a screenful is, for a fast turn of the browse knob. */
	onPage: (rows: number) => void;
	onLoad: (deck: DeckId, track: Track) => void;
	/** A double-click: the song goes on whichever deck takes it. */
	onLoadHere: (track: Track) => void;
	/** Which song is on each deck, to mark its row. */
	onDeck: readonly [number | null, number | null];
	/** The last song loaded and its deck, whose mark pops in on its row. */
	landed: Landed | null;
	/** The landed song's mark has popped in, so it does not pop again as its row scrolls back. */
	onLandedShown: () => void;
	/** How the songs are ordered; null for the list's own order. */
	sort: Sort | null;
	onSort: (sort: Sort | null) => void;
	className?: string;
	/** The song list, which takes the browser's keys in both panes. */
	listRef: React.RefObject<HTMLDivElement | null>;
}) {
	const song = highlightedSong(cursor, songs);
	/** Does what `key` asks; false when it asks nothing here, to leave the key to the app. */
	const act = (key: BrowseKey): boolean => {
		const sizes = { lists, songs: songs.length, page: pageRows(listRef) };
		if (onMove((was) => keyedCursor(was, key, sizes))) {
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
		<div className={cn("flex min-h-0 min-w-0 flex-col border-hairline border-t", className)}>
			<SongHeader sort={sort} onSort={onSort} />
			<SongList
				songs={songs}
				cursor={cursor}
				onMove={onMove}
				onPage={onPage}
				onLoad={onLoad}
				onLoadHere={onLoadHere}
				onDeck={onDeck}
				landed={landed}
				onLandedShown={onLandedShown}
				onKeyDown={onKeyDown}
				listRef={listRef}
			/>
		</div>
	);
}

/** How many song rows the song list shows at once. */
function pageRows(list: React.RefObject<HTMLDivElement | null>): number {
	return Math.max(1, Math.floor((list.current?.clientHeight ?? ROW * 10) / ROW) - 1);
}

/** Whether row `song` is wholly in `list`'s view, `height` tall. */
function rowInView(list: HTMLElement, song: number, height: number): boolean {
	const top = song * ROW;
	return top >= list.scrollTop && top + ROW <= list.scrollTop + height;
}

/** Scrolls `list` just enough to show row `song` in a view `height` tall; true when it scrolled. */
function scrollToRow(list: HTMLElement, song: number, height: number): boolean {
	const top = song * ROW;
	const from = list.scrollTop;
	if (top < from) {
		list.scrollTop = top;
	} else if (top + ROW > from + height) {
		list.scrollTop = top + ROW - height;
	}
	return list.scrollTop !== from;
}

/**
 * The highlight, laid out on its new row, `rows` from where it was. It glides from there only for
 * a move on its own within the view (`glide`): while the list scrolls under it, from a row out of
 * view, or when the next move comes before a glide is over, it is on its row at once, so it never
 * trails the row it names.
 */
function glideHighlight(highlight: HTMLElement, rows: number, glide: boolean) {
	for (const running of highlight.getAnimations()) {
		running.cancel();
	}
	if (glide && !reducedMotion()) {
		highlight.animate([{ translate: `0 ${rows * ROW}px` }, { translate: "0 0" }], BROWSE_GLIDE);
	}
}

function SongList({
	songs,
	cursor,
	onMove,
	onPage,
	onLoad,
	onLoadHere,
	onDeck,
	landed,
	onLandedShown,
	onKeyDown,
	listRef,
}: {
	songs: readonly Track[];
	cursor: BrowseCursor;
	onMove: (step: (cursor: BrowseCursor) => BrowseCursor) => boolean;
	onPage: (rows: number) => void;
	onLoad: (deck: DeckId, track: Track) => void;
	onLoadHere: (track: Track) => void;
	onDeck: readonly [number | null, number | null];
	landed: Landed | null;
	onLandedShown: () => void;
	onKeyDown: (e: KeyboardEvent<HTMLDivElement>) => void;
	listRef: React.RefObject<HTMLDivElement | null>;
}) {
	const active = cursor.pane === "songs";
	const [view, setView] = useState({ top: 0, height: 0 });
	const latestPage = useRef(onPage);
	latestPage.current = onPage;
	useEffect(() => {
		const list = listRef.current;
		if (!list) {
			return;
		}
		const measure = () => {
			setView({ top: list.scrollTop, height: list.clientHeight });
			latestPage.current(pageRows(listRef));
		};
		measure();
		const observer = new ResizeObserver(measure);
		observer.observe(list);
		return () => observer.disconnect();
	}, [listRef]);
	const bar = useRef<HTMLDivElement>(null);
	const lastMove = useRef({ song: cursor.song, songs, at: 0 });
	// The highlighted row is kept in view as it moves or the list changes size, by scrolling just
	// enough, and the rows now in view are drawn before the page is. A list not yet laid out
	// (shorter than a row) is left alone.
	useLayoutEffect(() => {
		const list = listRef.current;
		if (!list || view.height < ROW) {
			return;
		}
		const was = lastMove.current;
		const fromInView = rowInView(list, was.song, view.height);
		const scrolled = scrollToRow(list, cursor.song, view.height);
		if (scrolled) {
			setView({ top: list.scrollTop, height: list.clientHeight });
		}
		const now = performance.now();
		lastMove.current = { song: cursor.song, songs, at: now };
		const highlight = bar.current;
		if (highlight && was.song !== cursor.song) {
			const alone = now - was.at > BROWSE_GLIDE.duration;
			const glide = alone && fromInView && !scrolled && was.songs === songs;
			glideHighlight(highlight, was.song - cursor.song, glide);
		}
	}, [cursor.song, songs, view.height, listRef]);
	const first = Math.max(0, Math.floor(view.top / ROW) - OVERSCAN);
	const last = Math.min(songs.length, Math.ceil((view.top + view.height) / ROW) + OVERSCAN);
	const highlighted = songs[cursor.song];
	return (
		<div
			ref={listRef}
			role="listbox"
			aria-label="Songs"
			aria-activedescendant={active && highlighted ? `perform-song-${highlighted.id}` : undefined}
			tabIndex={0}
			onKeyDown={onKeyDown}
			onScroll={(e) =>
				setView({ top: e.currentTarget.scrollTop, height: e.currentTarget.clientHeight })
			}
			className="relative min-h-0 flex-1 select-none overflow-y-auto overscroll-contain outline-none"
		>
			{songs.length === 0 ? (
				<EmptyState title="No songs" />
			) : (
				<div className="relative" style={{ height: songs.length * ROW }}>
					<div
						ref={bar}
						aria-hidden="true"
						className={cn(
							"pointer-events-none absolute inset-x-0 top-0",
							active ? cn(ROW_CHOSEN, ROW_RULE) : "bg-muted",
						)}
						style={{ height: ROW, transform: `translateY(${cursor.song * ROW}px)` }}
					/>
					{songs.slice(first, last).map((track, offset) => (
						<SongRow
							key={track.id}
							track={track}
							index={first + offset}
							chosen={first + offset === cursor.song}
							decks={DECKS.filter((_, at) => onDeck[at] === track.id).map((d) => d.number)}
							landedOn={
								landed?.song === track.id
									? (DECKS.find((d) => d.deck === landed.deck)?.number ?? null)
									: null
							}
							onLandedShown={onLandedShown}
							onPress={() => onMove((was) => pressSong(was, first + offset))}
							onLoad={onLoad}
							onLoadHere={onLoadHere}
						/>
					))}
				</div>
			)}
		</div>
	);
}

/** The songs' column headings, as the app's other sortable lists have them; pressing one sorts by it. */
function SongHeader({ sort, onSort }: { sort: Sort | null; onSort: (sort: Sort | null) => void }) {
	const Arrow = sort?.desc ? ArrowDown : ArrowUp;
	return (
		<div
			className={cn(
				SONG_GRID,
				PAGE_SIDES,
				"h-7 shrink-0 items-center border-hairline border-b text-muted-foreground text-xs",
			)}
		>
			{COLUMNS.map((column) => {
				const on = sort?.key === column.key;
				return (
					<button
						key={column.key}
						type="button"
						aria-label={`Sort by ${column.label}`}
						aria-pressed={on}
						onClick={() => onSort(nextSort(sort, column.key))}
						className={cn(
							"group/col flex min-w-0 items-center gap-1 rounded-sm outline-none transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/60",
							column.figure && "flex-row-reverse",
							on && "text-foreground",
						)}
					>
						<span className="truncate">{column.label}</span>
						<Arrow
							aria-hidden="true"
							className={cn(
								"size-3 shrink-0 transition-opacity",
								on ? "opacity-70" : "opacity-0 group-hover/col:opacity-40",
							)}
						/>
					</button>
				);
			})}
		</div>
	);
}

function SongRow({
	track,
	index,
	chosen,
	decks,
	landedOn,
	onLandedShown,
	onPress,
	onLoad,
	onLoadHere,
}: {
	track: Track;
	index: number;
	chosen: boolean;
	/** The decks this song is on. */
	decks: readonly (1 | 2)[];
	/** The deck this song was the last loaded on. */
	landedOn: 1 | 2 | null;
	onLandedShown: () => void;
	onPress: () => void;
	onLoad: (deck: DeckId, track: Track) => void;
	onLoadHere: (track: Track) => void;
}) {
	const outsideButtons = (target: EventTarget) =>
		!(target instanceof Element && target.closest("button"));
	return (
		<div
			id={`perform-song-${track.id}`}
			role="option"
			aria-selected={chosen}
			tabIndex={-1}
			onPointerDown={(e) => outsideButtons(e.target) && onPress()}
			onDoubleClick={(e) => outsideButtons(e.target) && onLoadHere(track)}
			className={cn(
				SONG_GRID,
				PAGE_SIDES,
				"group absolute inset-x-0 top-0 cursor-default items-center border-hairline border-b text-sm transition-colors",
				!chosen && ROW_HOVER,
			)}
			style={{ height: ROW, transform: `translateY(${index * ROW}px)` }}
		>
			<span className="flex min-w-0 items-center gap-1.5">
				{decks.map((deck) => (
					<span
						key={deck}
						role="img"
						aria-label={`On deck ${deck}`}
						onAnimationEnd={deck === landedOn ? onLandedShown : undefined}
						className={cn(
							"grid size-4 shrink-0 place-items-center rounded-sm bg-primary/20 font-semibold text-[0.625rem] text-primary",
							deck === landedOn &&
								"fade-in-0 zoom-in-50 animate-in motion-pop motion-reduce:animate-none",
						)}
					>
						{deck}
					</span>
				))}
				<span className="truncate">{track.title}</span>
			</span>
			<span className="truncate text-muted-foreground">{track.artist}</span>
			<span className={cn(FIGURE, "text-right text-muted-foreground")}>
				{track.bpm === null ? "–" : track.bpm.toFixed(track.bpm % 1 === 0 ? 0 : 1)}
			</span>
			<span className="text-right">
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
					"flex justify-end gap-1 opacity-0 focus-within:opacity-100 group-hover:opacity-100",
					chosen && "opacity-100",
				)}
			>
				{DECKS.map(({ deck, number, toward: Toward }) => (
					<button
						key={deck}
						type="button"
						tabIndex={-1}
						aria-label={`Load to deck ${number}`}
						data-hint={`Load to deck ${number} (${number})`}
						onClick={() => onLoad(deck, track)}
						className={cn(
							"press-squash flex h-6 items-center gap-0.5 rounded-md bg-foreground/[0.06] px-1.5 font-mono font-semibold text-muted-foreground text-xs tabular-nums outline-none hover:bg-primary hover:text-primary-foreground focus-visible:ring-2 focus-visible:ring-ring/60 [&_svg]:size-3",
							deck === "two" && "flex-row-reverse",
						)}
					>
						<Toward aria-hidden="true" />
						{number}
					</button>
				))}
			</span>
		</div>
	);
}
