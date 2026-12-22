import { GripVertical, Trash2, X } from "lucide-react";
import {
	type PointerEvent,
	type ReactNode,
	useCallback,
	useEffect,
	useLayoutEffect,
	useRef,
} from "react";
import { AddToPlaylistMenu } from "#/components/add-to-playlist-menu.tsx";
import { SwipeActions } from "#/components/phone/swipe-actions.tsx";
import { Song } from "#/components/song.tsx";
import { Button } from "#/components/ui/button.tsx";
import { Fold, useFold } from "#/components/ui/fold.tsx";
import { usePlayer } from "#/context/player-context.ts";
import { useUndo } from "#/context/undo-context.ts";
import type { Track } from "#/lib/api.ts";
import {
	type DragPayload,
	startDrag,
	useCarried,
	useDragPayload,
	useDropAim,
	useDropZone,
	type ZoneAim,
} from "#/lib/drag-drop.ts";
import { feel } from "#/lib/haptics.ts";
import { useKeyScope } from "#/lib/keys.ts";
import { songs } from "#/lib/library-changes.ts";
import { useListMotion } from "#/lib/list-motion.ts";
import { ROW_HOVER } from "#/lib/page-layout.ts";
import { previewOrder } from "#/lib/sidebar-order.ts";
import { typeScale } from "#/lib/type-scale.ts";
import { undoClearUpNext, undoMoveInQueue } from "#/lib/undo-entries.ts";
import { useTouch } from "#/lib/use-phone-layout.ts";
import { shortcutRuns } from "#/lib/use-shortcuts.ts";
import { cn } from "#/lib/utils.ts";

/** How many waiting songs the list draws at first and at each "Show more", so a long queue stays cheap. */
const DRAWN_AT_ONCE = 200;

/** The list's name among the places a dragged item can move in. */
const LIST = "queue";

const keyOf = (row: Row) => row.key;

interface Row {
	/** The song's id, and which time it waits when it waits more than once: kept as it moves. */
	key: string;
	/** Its place in the queue. */
	at: number;
	track: Track;
}

/** Waiting songs as rows, the first of them at `from` in the queue. */
function waitingRows(tracks: readonly Track[], from: number): Row[] {
	const seen = new Map<number, number>();
	return tracks.map((track, offset) => {
		const times = seen.get(track.id) ?? 0;
		seen.set(track.id, times + 1);
		return { key: `${track.id}#${times}`, at: from + offset, track };
	});
}

/** The waiting song being dragged, if one of this list is. */
const queueKeyOf = (payload: DragPayload | null) =>
	payload?.type === "queue" ? payload.key : null;

/** Waiting songs say nothing as they are dragged over each other: the list shows the new order. */
const QUIET_MOVE = { accepts: true, verb: "" } as const;

/**
 * Which side of the row in `seat` a song dragged from `from` goes: past it, the way it came. A
 * finger moves it as soon as it reaches the row, a mouse past the row's middle; null until then.
 */
function sideTowards(from: number, seat: number, down: number, touch: boolean) {
	const side = seat > from ? "after" : "before";
	const past = touch || (side === "after" ? down >= 0.5 : down < 0.5);
	return past ? side : null;
}

/** Each row the dragged song passes is felt. */
function useRowsFelt(moving: string | null, aim: ZoneAim | null) {
	const passed = aim?.place && `${aim.place.target} ${aim.place.side}`;
	useEffect(() => {
		if (moving !== null && passed !== undefined) {
			feel("tick");
		}
	}, [moving, passed]);
}

/**
 * The playing song and the songs waiting after it, in the order they play: each plays when
 * pressed, can be taken out, and moves by dragging it or with Alt and an arrow key. A finger drags
 * it by its handle and takes it out with a swipe. Under repeat all the queue then starts over,
 * which the list says rather than drawing the songs again.
 */
export function UpNext({
	nowPlaying = true,
	className,
}: {
	/** Shows the playing song above the waiting ones; off where the page shows it already. */
	nowPlaying?: boolean;
	className?: string;
}) {
	const p = usePlayer();
	const touch = useTouch();
	/** A finger moves a song by its handle and swipes it out; a mouse drags the row and has an X. */
	const Waiting = touch ? FingerRow : PointerRow;
	const { record, undo } = useUndo();
	// The card the list opens in has the keys while it is open (`key-routing.ts`); Undo is the one
	// key of the app's it lets through, as its moves and Clear are undone from here.
	useKeyScope({
		name: "undo in Up next",
		layer: "overlay",
		onKey: (e, reach) => {
			if (!shortcutRuns(e, "undo", reach)) {
				return false;
			}
			void undo();
			return true;
		},
	});
	const latest = useRef(p);
	latest.current = p;
	/** Moves a waiting song to `to` in the queue, which Undo puts back. */
	const move = (row: Row, to: number) => {
		if (to !== row.at) {
			p.moveInQueue(row.at, to);
			record(
				undoMoveInQueue(
					row.track,
					row.at,
					() => latest.current,
					(from, back) => latest.current.moveInQueue(from, back),
				),
			);
		}
	};
	const clear = () => {
		const putBack = undoClearUpNext(p.queue.slice(p.index + 1), p.playNext);
		p.clearUpcoming();
		if (putBack) {
			record(putBack);
		}
	};
	const waiting = p.queue.length - p.index - 1;
	const fold = useFold(p.queue.slice(p.index + 1), { first: DRAWN_AT_ONCE, page: DRAWN_AT_ONCE });
	const rows = waitingRows(fold.items, p.index + 1);
	const moving = queueKeyOf(useDragPayload());
	const carried = queueKeyOf(useCarried());
	const aim = useDropAim();
	const shown = previewOrder(rows, keyOf, LIST, moving, aim?.place);
	const shownKeys = shown.map(keyOf);
	const moveRows = useListMotion();
	useRowsFelt(moving, aim);

	// The list itself takes the drop, not its rows: those slide aside as the song passes them, so the
	// row drawn under the pointer is not the one whose place it is in.
	const zoneRef = useDropZone({
		aim: (payload, down) => {
			const movedKey = queueKeyOf(payload);
			if (movedKey === null) {
				return null;
			}
			const seats = down * shownKeys.length;
			const seat = Math.min(Math.floor(seats), shownKeys.length - 1);
			const target = shownKeys[seat];
			if (target === undefined || target === movedKey) {
				return "hold";
			}
			const side = sideTowards(shownKeys.indexOf(movedKey), seat, seats - seat, touch);
			return side === null
				? "hold"
				: { side, mark: "none", verdict: QUIET_MOVE, place: { list: LIST, target, side } };
		},
		drop: (payload) => {
			const movedKey = queueKeyOf(payload);
			const from = rows.find((row) => row.key === movedKey);
			if (from !== undefined) {
				move(from, p.index + 1 + shownKeys.indexOf(from.key));
			}
			return "origin";
		},
	});
	const holdList = useCallback(
		(list: HTMLOListElement | null) => {
			zoneRef(list);
			const stopMoving = touch ? moveRows(list) : undefined;
			return () => {
				stopMoving?.();
				zoneRef(null);
			};
		},
		[zoneRef, moveRows, touch],
	);

	/** Moves a waiting song one place, staying among the waiting songs. */
	const nudge = (row: Row, step: -1 | 1) => {
		const to = row.at + step;
		if (to > p.index && to < p.queue.length) {
			move(row, to);
		}
	};

	return (
		<div className={cn("space-y-3", className)}>
			{nowPlaying && p.current && (
				<section aria-label="Now playing" className="space-y-1">
					<h3 className={cn(typeScale.eyebrow, "px-2")}>Now playing</h3>
					<div className="flex items-center gap-2.5 px-2">
						<Song song={p.current}>
							<Song.Cover size="md" />
							<Song.Names>
								<Song.Title className="font-medium" />
								<Song.Artist />
							</Song.Names>
						</Song>
					</div>
				</section>
			)}
			<section aria-label="Up next" className="space-y-1">
				<div className="flex h-7 pointer-coarse:h-11 items-center justify-between gap-2 px-2">
					<h3 className={typeScale.eyebrow}>
						Up next{waiting > 0 && <span className="tabular-nums"> · {songs(waiting)}</span>}
					</h3>
					{waiting > 0 && (
						<Button
							variant="ghost"
							size="xs"
							data-hint="Take every waiting song out of the queue"
							onClick={clear}
						>
							Clear
						</Button>
					)}
				</div>
				{waiting === 0 ? (
					<p className="px-2 py-3 text-muted-foreground text-sm">
						{p.repeat === "all" && p.queue.length > 0
							? "The queue starts over after this song"
							: "Nothing is waiting"}
					</p>
				) : (
					<ol
						ref={holdList}
						className={
							touch
								? "divide-y divide-hairline overflow-hidden rounded-xl border border-hairline bg-well"
								: "space-y-px"
						}
					>
						{shown.map((row, seat) => (
							<Waiting key={row.key} row={row} carried={carried === row.key}>
								<PlayNow row={row} seat={seat} onNudge={(step) => nudge(row, step)} />
							</Waiting>
						))}
					</ol>
				)}
				<Fold.More fold={fold} className="ml-0" />
				<QueueNotes waiting={waiting} />
			</section>
		</div>
	);
}

/** What the rows do not say: what repeat does after them. */
function QueueNotes({ waiting }: { waiting: number }) {
	const p = usePlayer();
	return (
		<>
			{waiting > 0 && p.repeat === "all" && (
				<p className="px-2 pt-1 text-muted-foreground text-xs">Then the queue starts over.</p>
			)}
			{p.repeat === "one" && p.current && (
				<p className="px-2 pt-1 text-muted-foreground text-xs">
					This song plays again until Next is pressed.
				</p>
			)}
		</>
	);
}

/** What pointing at a waiting song says, its title included. */
const PLAY_HINT = "Play now. Drag, or press Alt and ↑ or ↓, to move it";

/**
 * A waiting song: pressed it plays now, and Alt with an arrow key moves it. Its number, cover,
 * names, then its BPM over its key, the two figures a DJ checks before choosing what plays next.
 */
function PlayNow({
	row,
	seat,
	onNudge,
}: {
	row: Row;
	/** Its place among the waiting songs as drawn, shown as a number. */
	seat: number;
	onNudge: (step: -1 | 1) => void;
}) {
	const p = usePlayer();
	const { at, track } = row;
	const button = useRef<HTMLButtonElement>(null);
	/** Set as the song is moved from the keyboard: the row may be put back in the page, losing focus. */
	const keepFocus = useRef(false);
	useLayoutEffect(() => {
		if (keepFocus.current && at >= 0) {
			keepFocus.current = false;
			button.current?.focus();
		}
	}, [at]);
	return (
		<button
			ref={button}
			type="button"
			aria-label={`Play ${track.title} now`}
			data-hint={PLAY_HINT}
			onClick={() => p.jumpTo(at)}
			onKeyDown={(e) => {
				if (e.altKey && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
					e.preventDefault();
					keepFocus.current = true;
					onNudge(e.key === "ArrowUp" ? -1 : 1);
				}
			}}
			className="flex min-w-0 flex-1 items-center gap-2.5 rounded-lg px-2 py-1.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring/60 pointer-coarse:min-h-14 pointer-coarse:w-full pointer-coarse:pl-3"
		>
			<Song song={track}>
				<Song.Number index={seat} />
				<Song.Cover size="sm" box="size-8 pointer-coarse:size-10 pointer-coarse:rounded-md" />
				<Song.Names>
					<Song.Title hint={PLAY_HINT} />
					<Song.Artist />
				</Song.Names>
				<Song.Figures className="flex-col items-end gap-0.5 text-muted-foreground">
					<Song.Bpm className="text-2xs" />
					<Song.Key />
				</Song.Figures>
			</Song>
		</button>
	);
}

/** Picks the waiting song up to move it, from a press on the row (`item`) or on its handle. */
function useLift(key: string, byTouch: boolean) {
	const item = useRef<HTMLLIElement>(null);
	const lift = (e: PointerEvent<HTMLElement>) => {
		const face = item.current;
		if (face !== null) {
			startDrag(e, { origin: face, face, byTouch, payload: () => ({ type: "queue", key }) });
		}
	};
	return { item, lift };
}

interface WaitingProps {
	row: Row;
	/** Picked up and being moved: it stays dim where it would land. */
	carried: boolean;
	/** The song itself: `PlayNow`. */
	children: ReactNode;
}

/** A waiting song for a mouse: dragged by the row itself, taken out with its X. */
function PointerRow({ row, carried, children }: WaitingProps) {
	const p = usePlayer();
	const { item, lift } = useLift(row.key, false);
	return (
		<li
			ref={item}
			data-carried={carried}
			className={cn("flex items-center gap-1 rounded-lg pr-1 transition-opacity", ROW_HOVER)}
			onPointerDown={lift}
		>
			{children}
			<Button
				variant="ghost"
				size="icon-sm"
				aria-label={`Take ${row.track.title} out of the queue`}
				data-hint="Take out of the queue"
				onClick={() => p.removeFromQueue(row.at)}
				className="text-muted-foreground"
			>
				<X />
			</Button>
		</li>
	);
}

/**
 * A waiting song for a finger, which scrolls the list when on the row: moved by its handle, taken
 * out with a swipe, and holding it opens its menu.
 */
function FingerRow({ row, carried, children }: WaitingProps) {
	const p = usePlayer();
	const { item, lift } = useLift(row.key, true);
	const { at, track } = row;
	return (
		<li ref={item} data-carried={carried} className="transition-opacity">
			<SwipeActions
				actions={[
					{
						label: `Take ${track.title} out of the queue`,
						short: "Remove",
						icon: <Trash2 />,
						tone: "destructive",
						onSelect: () => p.removeFromQueue(at),
					},
				]}
			>
				<div className="flex items-center">
					{/* Holding the song opens its menu; the handle beside it only moves it. */}
					<div className="min-w-0 flex-1">
						<AddToPlaylistMenu
							tracks={[track]}
							label={track.title}
							onPlay={() => p.jumpTo(at)}
							extra={[
								{
									label: "Remove from queue",
									icon: <Trash2 />,
									destructive: true,
									onSelect: () => p.removeFromQueue(at),
								},
							]}
						>
							{children}
						</AddToPlaylistMenu>
					</div>
					<button
						type="button"
						aria-label={`Move ${track.title}`}
						onPointerDown={lift}
						className="grid h-14 w-11 shrink-0 touch-none place-items-center text-muted-foreground/70 outline-none focus-visible:ring-2 focus-visible:ring-ring/60 focus-visible:ring-inset"
					>
						<GripVertical className="size-5" />
					</button>
				</div>
			</SwipeActions>
		</li>
	);
}
