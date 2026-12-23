import { ArrowDown, ArrowUp, ArrowUpLeft, ArrowUpRight } from "lucide-react";
import {
	type CSSProperties,
	type KeyboardEvent,
	type ReactNode,
	useEffect,
	useLayoutEffect,
	useRef,
	useState,
} from "react";
import { ChooseLibraryFolder } from "#/components/choose-library-folder.tsx";
import { EmptyState } from "#/components/page.tsx";
import { Song } from "#/components/song.tsx";
import { TagName } from "#/components/tag-icon.tsx";
import type { DeckId, Track } from "#/lib/api.ts";
import { carriedSongIds, songsDrag, startDrag, useCarried } from "#/lib/drag-drop.ts";
import { yearOf } from "#/lib/filter-rules.ts";
import { clock } from "#/lib/format.ts";
import { useKeyScope } from "#/lib/keys.ts";
import { reducedMotion } from "#/lib/motion.ts";
import { listNames } from "#/lib/names.ts";
import { PAGE_SIDES, ROW_CHOSEN, ROW_HOVER, ROW_RULE } from "#/lib/page-layout.ts";
import {
	BROWSE_GLIDE,
	type BrowseCursor,
	type BrowseKey,
	type BrowseStep,
	browseKey,
	keyedCursor,
	pressSong,
} from "#/lib/perform-browse.ts";
import {
	type Match,
	matchOf,
	type PerformView,
	ROW_HEIGHT,
	SONG_COLUMNS,
	type SongColumn,
} from "#/lib/perform-view.ts";
import { fieldOf, type Sort, type SortKey } from "#/lib/track-fields.ts";
import { tourTarget } from "#/lib/tutorial-script.ts";
import { useInTagOrder } from "#/lib/use-library-tags.ts";
import { cn } from "#/lib/utils.ts";
import { FIGURE } from "#/lib/vinyl.ts";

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

type ColumnId = SortKey | "match" | SongColumn | "load";

/** One column of the song list: its heading, its width in the grid, and the cell it draws a song in. */
interface Column {
	id: ColumnId;
	/** The heading's words; none for a column that needs no name. */
	label: string;
	/** What pressing the heading sorts by, when it sorts. */
	sort: SortKey | null;
	/** A figure, set to the right. */
	figure: boolean;
	width: string;
	Cell: (row: RowFacts) => ReactNode;
}

/** What a row's cells are drawn from, besides the song itself (`Song`'s parts read that). */
interface RowFacts {
	track: Track;
	chosen: boolean;
	/** How the song suits the one the room hears, when that is shown. */
	fit: Match | null;
	/** The decks this song is on. */
	decks: readonly (1 | 2)[];
	/** The deck this song was the last loaded on. */
	landedOn: 1 | 2 | null;
	onLandedShown: () => void;
	onLoad: (deck: DeckId, track: Track) => void;
}

const QUIET = "text-muted-foreground";

const COLUMNS: readonly Column[] = [
	{ id: "match", label: "", sort: null, figure: false, width: "0.5rem", Cell: MatchCell },
	{
		id: "cover",
		label: "",
		sort: null,
		figure: false,
		width: "calc(var(--row) - 6px)",
		Cell: () => <Song.Cover box="size-[calc(var(--row)-6px)] rounded-sm" />,
	},
	{
		id: "title",
		label: "Title",
		sort: "title",
		figure: false,
		width: "minmax(0,1.3fr)",
		Cell: TitleCell,
	},
	{
		id: "artist",
		label: "Artist",
		sort: "artist",
		figure: false,
		width: "minmax(0,1fr)",
		// A cell of its own, so a song by nobody leaves the column empty.
		Cell: () => (
			<span className="min-w-0">
				<Song.Artist className="text-[length:inherit]" />
			</span>
		),
	},
	{
		id: "genre",
		label: "Genre",
		sort: null,
		figure: false,
		width: "minmax(0,0.7fr)",
		Cell: ({ track }) => (
			<span className={cn("truncate", QUIET)}>{listNames(fieldOf(track, "genre"))}</span>
		),
	},
	{
		id: "year",
		label: "Year",
		sort: null,
		figure: true,
		width: "3rem",
		Cell: ({ track }) => <span className={cn(FIGURE, QUIET, "text-right")}>{yearOf(track)}</span>,
	},
	{ id: "tags", label: "Tags", sort: null, figure: false, width: "minmax(0,1fr)", Cell: TagsCell },
	{
		id: "bpm",
		label: "BPM",
		sort: "bpm",
		figure: true,
		width: "3.5rem",
		// A tempo that suits the live song reads at full strength.
		Cell: ({ fit }) => <Song.Bpm className={cn("text-right", !fit?.tempo && QUIET)} />,
	},
	{
		id: "key",
		label: "Key",
		sort: "key",
		figure: true,
		width: "3.5rem",
		Cell: () => (
			<span className="text-right">
				<Song.Key>
					<span className={QUIET}>–</span>
				</Song.Key>
			</span>
		),
	},
	{
		id: "duration",
		label: "Time",
		sort: "duration",
		figure: true,
		width: "3.5rem",
		Cell: ({ track }) => (
			<span className={cn(FIGURE, QUIET, "text-right")}>
				{track.durationMs === null ? "–" : clock(track.durationMs / 1000)}
			</span>
		),
	},
	{ id: "load", label: "", sort: null, figure: false, width: "4.5rem", Cell: LoadCell },
];

/** The song list's columns as `view` asks for them, in the list's order. */
function columnsFor(view: PerformView): readonly Column[] {
	const left = new Set<ColumnId>(SONG_COLUMNS.filter((column) => !view.columns[column]));
	if (view.match !== "mark") {
		left.add("match");
	}
	return COLUMNS.filter((column) => !left.has(column.id));
}

function gridOf(columns: readonly Column[]) {
	return { gridTemplateColumns: columns.map((column) => column.width).join(" ") };
}

const SONG_GRID = "grid gap-3";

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
	song,
	onMove,
	onFold,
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
	view,
	playing,
}: {
	view: PerformView;
	/** The song the room hears, which matching goes by. */
	playing: Track | null;
	/** The open list's songs, as shown (sorted). */
	songs: readonly Track[];
	cursor: BrowseCursor;
	/** The song the keys that load take, if any (`highlightedSong`). */
	song: Track | undefined;
	/** Moves the highlight by `step`; false when it does not move. */
	onMove: (step: BrowseStep) => boolean;
	/** Opens or closes the folder the highlight is on, when `key` does; false when it does not. */
	onFold: (key: BrowseKey) => boolean;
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
	const row = ROW_HEIGHT[view.rowDensity];
	const columns = columnsFor(view);
	/** Does what `key` asks; false when it asks nothing here, to leave the key to the app. */
	const act = (key: BrowseKey): boolean => {
		if (onFold(key)) {
			return true;
		}
		const sizes = { songs: songs.length, page: pageRows(listRef, row) };
		if (onMove((was, lists) => keyedCursor(was, key, { ...sizes, lists }))) {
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
	// With the focus on a deck's button the list still takes its keys, but for the two that work
	// the focused control and move the focus.
	useKeyScope({
		name: "Perform: the song list",
		layer: "list",
		pane: "main",
		onKey: (e, reach) => {
			const key = reach === "all" && e.key !== "Enter" && e.key !== "Tab" ? browseKey(e) : null;
			return key !== null && act(key);
		},
	});
	const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
		// Enter on the empty list's own button presses it.
		if (e.key === "Enter" && e.target instanceof HTMLButtonElement) {
			return;
		}
		const key = browseKey(e);
		if (key !== null && act(key)) {
			e.preventDefault();
			e.stopPropagation();
		}
	};
	return (
		<div
			// The rows' height, which their covers and keys are sized from.
			style={{ "--row": `${row}px` } as CSSProperties}
			className={cn(
				"flex min-h-0 min-w-0 flex-col border-hairline border-t",
				view.rowDensity === "compact" ? "text-xs" : "text-sm",
				className,
			)}
		>
			<SongHeader sort={sort} onSort={onSort} columns={columns} />
			<SongList
				row={row}
				columns={columns}
				match={view.match}
				playing={playing}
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

/** Whether a song fits the live one in neither key nor tempo. */
function unsuited(fit: Match | null): boolean {
	return fit !== null && !(fit.key || fit.tempo);
}

/** How many song rows the song list shows at once. */
function pageRows(list: React.RefObject<HTMLDivElement | null>, row: number): number {
	return Math.max(1, Math.floor((list.current?.clientHeight ?? row * 10) / row) - 1);
}

/** Whether row `song` is wholly in `list`'s view, `height` tall. */
function rowInView(list: HTMLElement, song: number, height: number, row: number): boolean {
	const top = song * row;
	return top >= list.scrollTop && top + row <= list.scrollTop + height;
}

/** Scrolls `list` just enough to show row `song` in a view `height` tall; true when it scrolled. */
function scrollToRow(list: HTMLElement, song: number, height: number, row: number): boolean {
	const top = song * row;
	const from = list.scrollTop;
	if (top < from) {
		list.scrollTop = top;
	} else if (top + row > from + height) {
		list.scrollTop = top + row - height;
	}
	return list.scrollTop !== from;
}

/**
 * The highlight, laid out on its new row, `rows` from where it was. It glides from there only for
 * a move on its own within the view (`glide`): while the list scrolls under it, from a row out of
 * view, or when the next move comes before a glide is over, it is on its row at once, so it never
 * trails the row it names.
 */
function glideHighlight(highlight: HTMLElement, rows: number, glide: boolean, row: number) {
	for (const running of highlight.getAnimations()) {
		running.cancel();
	}
	if (glide && !reducedMotion()) {
		highlight.animate([{ translate: `0 ${rows * row}px` }, { translate: "0 0" }], BROWSE_GLIDE);
	}
}

function SongList({
	row,
	columns,
	match,
	playing,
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
	onMove: (step: BrowseStep) => boolean;
	onPage: (rows: number) => void;
	onLoad: (deck: DeckId, track: Track) => void;
	onLoadHere: (track: Track) => void;
	onDeck: readonly [number | null, number | null];
	landed: Landed | null;
	onLandedShown: () => void;
	onKeyDown: (e: KeyboardEvent<HTMLDivElement>) => void;
	listRef: React.RefObject<HTMLDivElement | null>;
	row: number;
	columns: readonly Column[];
	match: PerformView["match"];
	playing: Track | null;
}) {
	const active = cursor.pane === "songs";
	const [view, setView] = useState({ top: 0, height: 0 });
	const carried = carriedSongIds(useCarried());
	const latestPage = useRef(onPage);
	latestPage.current = onPage;
	useEffect(() => {
		const list = listRef.current;
		if (!list) {
			return;
		}
		const measure = () => {
			setView({ top: list.scrollTop, height: list.clientHeight });
			latestPage.current(pageRows(listRef, row));
		};
		measure();
		const observer = new ResizeObserver(measure);
		observer.observe(list);
		return () => observer.disconnect();
	}, [listRef, row]);
	const bar = useRef<HTMLDivElement>(null);
	const lastMove = useRef({ song: cursor.song, songs, at: 0 });
	// The highlighted row is kept in view as it moves or the list changes size, by scrolling just
	// enough, and the rows now in view are drawn before the page is. A list not yet laid out
	// (shorter than a row) is left alone.
	useLayoutEffect(() => {
		const list = listRef.current;
		if (!list || view.height < row) {
			return;
		}
		const was = lastMove.current;
		const fromInView = rowInView(list, was.song, view.height, row);
		const scrolled = scrollToRow(list, cursor.song, view.height, row);
		if (scrolled) {
			setView({ top: list.scrollTop, height: list.clientHeight });
		}
		const now = performance.now();
		lastMove.current = { song: cursor.song, songs, at: now };
		const highlight = bar.current;
		if (highlight && was.song !== cursor.song) {
			const alone = now - was.at > BROWSE_GLIDE.duration;
			const glide = alone && fromInView && !scrolled && was.songs === songs;
			glideHighlight(highlight, was.song - cursor.song, glide, row);
		}
	}, [cursor.song, songs, view.height, listRef, row]);
	const first = Math.max(0, Math.floor(view.top / row) - OVERSCAN);
	const last = Math.min(songs.length, Math.ceil((view.top + view.height) / row) + OVERSCAN);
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
			className="relative min-h-0 flex-1 select-none overflow-y-scroll overscroll-contain outline-none"
		>
			{songs.length === 0 ? (
				<EmptyState title="No songs" action={<ChooseLibraryFolder />} />
			) : (
				<div className="relative" style={{ height: songs.length * row }}>
					<div
						ref={bar}
						aria-hidden="true"
						className={cn(
							"pointer-events-none absolute inset-x-0 top-0",
							active ? cn(ROW_CHOSEN, ROW_RULE) : "bg-muted",
						)}
						style={{ height: row, transform: `translateY(${cursor.song * row}px)` }}
					/>
					{songs.slice(first, last).map((track, offset) => (
						<SongRow
							key={track.id}
							facts={{
								track,
								chosen: first + offset === cursor.song,
								fit: match === "off" ? null : matchOf(track, playing),
								decks: DECKS.filter((_, at) => onDeck[at] === track.id).map((d) => d.number),
								landedOn:
									landed?.song === track.id
										? (DECKS.find((d) => d.deck === landed.deck)?.number ?? null)
										: null,
								onLandedShown,
								onLoad,
							}}
							index={first + offset}
							row={row}
							columns={columns}
							dimmed={match === "dim" && unsuited(matchOf(track, playing))}
							carried={carried.has(track.id)}
							onPress={() => onMove((was) => pressSong(was, first + offset))}
							onLoadHere={onLoadHere}
						/>
					))}
				</div>
			)}
		</div>
	);
}

/** The songs' column headings, as the app's other sortable lists have them; pressing one sorts by it. */
function SongHeader({
	sort,
	onSort,
	columns,
}: {
	sort: Sort | null;
	onSort: (sort: Sort | null) => void;
	columns: readonly Column[];
}) {
	return (
		<div
			style={gridOf(columns)}
			className={cn(
				SONG_GRID,
				PAGE_SIDES,
				// The rows' scrollbar lane, kept here too, so headings stand over their cells.
				"h-7 shrink-0 items-center overflow-y-scroll border-hairline border-b text-muted-foreground text-xs",
			)}
		>
			{columns.map((column) => {
				const key = column.sort;
				return key === null ? (
					<span key={column.id} className={cn("truncate", column.figure && "text-right")}>
						{column.label}
					</span>
				) : (
					<SortHeading
						key={column.id}
						label={column.label}
						figure={column.figure}
						on={sort?.key === key}
						desc={sort?.desc ?? false}
						onPress={() => onSort(nextSort(sort, key))}
					/>
				);
			})}
		</div>
	);
}

/** A column's heading that sorts by it when pressed, with an arrow for which way. */
function SortHeading({
	label,
	figure,
	on,
	desc,
	onPress,
}: {
	label: string;
	figure: boolean;
	on: boolean;
	desc: boolean;
	onPress: () => void;
}) {
	const Arrow = desc ? ArrowDown : ArrowUp;
	return (
		<button
			type="button"
			aria-label={`Sort by ${label}`}
			aria-pressed={on}
			onClick={onPress}
			className={cn(
				"group/col flex min-w-0 items-center gap-1 rounded-sm outline-none transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/60",
				figure && "flex-row-reverse",
				on && "text-foreground",
			)}
		>
			<span className="truncate">{label}</span>
			<Arrow
				aria-hidden="true"
				className={cn(
					"size-3 shrink-0 transition-opacity",
					on ? "opacity-70" : "opacity-0 group-hover/col:opacity-40",
				)}
			/>
		</button>
	);
}

/** How a song suits the live one, in words and as a colour; nothing to say when neither fits. */
function matchWords(fit: Match): { words: string; tone: string } | null {
	if (fit.key && fit.tempo) {
		return { words: "Key and tempo suit the live song", tone: "bg-success" };
	}
	if (fit.key) {
		return { words: "Key suits the live song", tone: "bg-warning" };
	}
	if (fit.tempo) {
		return { words: "Tempo suits the live song", tone: "bg-warning" };
	}
	return null;
}

/** A dot for how the song suits the live one: both its key and tempo, one of them, or neither. */
function MatchCell({ fit }: RowFacts) {
	const shown = fit === null ? null : matchWords(fit);
	if (shown === null) {
		return <span />;
	}
	return (
		<span
			role="img"
			aria-label={shown.words}
			data-hint={shown.words}
			className={cn("size-2 rounded-full", shown.tone)}
		/>
	);
}

/** The song's title, after the number of each deck it is on. */
function TitleCell({ decks, landedOn, onLandedShown }: RowFacts) {
	return (
		<span className="flex min-w-0 items-center gap-1.5">
			{decks.map((deck) => (
				<span
					key={deck}
					role="img"
					aria-label={`On deck ${deck}`}
					onAnimationEnd={deck === landedOn ? onLandedShown : undefined}
					className={cn(
						"grid size-4 shrink-0 place-items-center rounded-sm bg-primary/20 font-semibold text-[0.625rem] text-primary-ink",
						deck === landedOn &&
							"fade-in-0 zoom-in-50 animate-in motion-pop motion-reduce:animate-none",
					)}
				>
					{deck}
				</span>
			))}
			<Song.Title className="text-[length:inherit]" />
		</span>
	);
}

/** The song's tags on one line, as the app's song lists name tags; what does not fit is cut. */
function TagsCell({ track }: RowFacts) {
	const inTagOrder = useInTagOrder();
	return (
		<span className="flex min-w-0 gap-1 overflow-hidden">
			{inTagOrder(track.tags, (tag) => tag).map((tag) => (
				<span
					key={tag}
					className="shrink-0 rounded-sm bg-foreground/[0.06] px-1 text-2xs text-muted-foreground leading-4"
				>
					<TagName name={tag} section="songs" />
				</span>
			))}
		</span>
	);
}

/** The keys that put the song on a deck, shown on the row under the pointer or the highlight. */
function LoadCell({ track, chosen, decks, onLoad }: RowFacts) {
	return (
		<span
			className={cn(
				"flex justify-end gap-1 opacity-0 focus-within:opacity-100 has-[[data-tour-lit]]:opacity-100 group-hover:opacity-100",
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
					// The tutorial loads a song that is on neither deck, so deck 2 gets another one.
					{...(decks.length === 0 ? tourTarget(`load-deck-${deck}`) : {})}
					onClick={() => onLoad(deck, track)}
					className={cn(
						"press-squash flex h-6 max-h-[calc(var(--row)-4px)] items-center gap-0.5 rounded-md bg-foreground/[0.06] px-1.5 font-mono font-semibold text-muted-foreground text-xs tabular-nums outline-none hover:bg-primary hover:text-primary-foreground focus-visible:ring-2 focus-visible:ring-ring/60 [&_svg]:size-3",
						deck === "two" && "flex-row-reverse",
					)}
				>
					<Toward aria-hidden="true" />
					{number}
				</button>
			))}
		</span>
	);
}

function SongRow({
	facts,
	index,
	row,
	columns,
	dimmed,
	carried,
	onPress,
	onLoadHere,
}: {
	facts: RowFacts;
	index: number;
	row: number;
	columns: readonly Column[];
	/** Drawn faint: it does not suit the live song, and the view dims those. */
	dimmed: boolean;
	/** Picked up and on its way to a deck. */
	carried: boolean;
	onPress: () => void;
	onLoadHere: (track: Track) => void;
}) {
	const { track, chosen } = facts;
	const outsideButtons = (target: EventTarget) =>
		!(target instanceof Element && target.closest("button"));
	return (
		<Song song={track}>
			<div
				id={`perform-song-${track.id}`}
				role="option"
				aria-selected={chosen}
				tabIndex={-1}
				data-carried={carried}
				onPointerDown={(e) => {
					if (outsideButtons(e.target)) {
						onPress();
						startDrag(e, { origin: e.currentTarget, payload: () => songsDrag([track]) });
					}
				}}
				onDoubleClick={(e) => outsideButtons(e.target) && onLoadHere(track)}
				className={cn(
					SONG_GRID,
					PAGE_SIDES,
					"group absolute inset-x-0 top-0 cursor-default items-center border-hairline border-b transition-[color,background-color,opacity]",
					!chosen && ROW_HOVER,
					dimmed && !chosen && "opacity-35",
				)}
				style={{ ...gridOf(columns), height: row, transform: `translateY(${index * row}px)` }}
			>
				{columns.map(({ id, Cell }) => (
					<Cell key={id} {...facts} />
				))}
			</div>
		</Song>
	);
}
