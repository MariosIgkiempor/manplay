import { X } from "lucide-react";
import { useLayoutEffect, useRef } from "react";
import { AlbumArt } from "#/components/album-art.tsx";
import { Button } from "#/components/ui/button.tsx";
import { KeyChip } from "#/components/vinyl/key-chip.tsx";
import { SideNumber } from "#/components/vinyl/side-number.tsx";
import { usePlayer } from "#/context/player-context.ts";
import type { Track } from "#/lib/api.ts";
import {
	type DragPayload,
	startDrag,
	useCarried,
	useDragPayload,
	useDropAim,
	useDropZone,
} from "#/lib/drag-drop.ts";
import { songs } from "#/lib/library-changes.ts";
import { formatBpm } from "#/lib/musical-key.ts";
import { ROW_HOVER } from "#/lib/page-layout.ts";
import { movesToward, placeKey, previewOrder } from "#/lib/sidebar-order.ts";
import { typeScale } from "#/lib/type-scale.ts";
import { useTouch } from "#/lib/use-phone-layout.ts";
import { cn } from "#/lib/utils.ts";

/** How many waiting songs the list draws; the rest are only counted, so a long queue stays cheap. */
const DRAWN_AT_MOST = 200;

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

/** The waiting songs of `queue` after `index`, the first `DRAWN_AT_MOST` of them. */
function waitingRows(queue: readonly Track[], index: number): Row[] {
	const seen = new Map<number, number>();
	return queue.slice(index + 1, index + 1 + DRAWN_AT_MOST).map((track, offset) => {
		const times = seen.get(track.id) ?? 0;
		seen.set(track.id, times + 1);
		return { key: `${track.id}#${times}`, at: index + 1 + offset, track };
	});
}

/** The waiting song being dragged, if one of this list is. */
const queueKeyOf = (payload: DragPayload | null) =>
	payload?.type === "queue" ? payload.key : null;

/** Waiting songs say nothing as they are dragged over each other: the list shows the new order. */
const QUIET_MOVE = { accepts: true, verb: "" } as const;

/**
 * The playing song and the songs waiting after it, in the order they play: each plays when
 * pressed, can be taken out, and moves by dragging it or with Alt and an arrow key. Under repeat
 * all the queue then starts over, which the list says rather than drawing the songs again.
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
	const waiting = p.queue.length - p.index - 1;
	const rows = waitingRows(p.queue, p.index);
	const moving = queueKeyOf(useDragPayload());
	const carried = queueKeyOf(useCarried());
	const aim = useDropAim();
	const shown = previewOrder(rows, keyOf, LIST, moving, aim?.place);
	const shownKeys = shown.map(keyOf);

	/** Puts the dragged song `movedKey` on `side` of `target`. */
	const place = (movedKey: string, target: string, side: "before" | "after") => {
		const from = rows.find((row) => row.key === movedKey);
		if (from !== undefined) {
			const order = placeKey(rows.map(keyOf), movedKey, target, side);
			p.moveInQueue(from.at, p.index + 1 + order.indexOf(movedKey));
		}
	};

	/** Moves a waiting song one place, staying among the waiting songs. */
	const nudge = (row: Row, step: -1 | 1) => {
		const to = row.at + step;
		if (to > p.index && to < p.queue.length) {
			p.moveInQueue(row.at, to);
		}
	};

	return (
		<div className={cn("space-y-3", className)}>
			{nowPlaying && p.current && (
				<section aria-label="Now playing" className="space-y-1">
					<h3 className={cn(typeScale.eyebrow, "px-2")}>Now playing</h3>
					<div className="flex items-center gap-2.5 px-2">
						<AlbumArt trackId={p.current.id} className="size-9 shrink-0 rounded-md" />
						<SongNames track={p.current} strong />
					</div>
				</section>
			)}
			<section aria-label="Up next" className="space-y-1">
				<div className="flex h-7 items-center justify-between gap-2 px-2">
					<h3 className={typeScale.eyebrow}>
						Up next{waiting > 0 && <span className="tabular-nums"> · {songs(waiting)}</span>}
					</h3>
					{waiting > 0 && (
						<Button
							variant="ghost"
							size="xs"
							data-hint="Take every waiting song out of the queue"
							onClick={p.clearUpcoming}
						>
							Clear
						</Button>
					)}
				</div>
				{waiting === 0 ? (
					<p className="px-2 py-3 text-muted-foreground text-sm">
						{p.repeat === "all" && p.queue.length > 0
							? "Nothing else is waiting: the queue starts over after this song."
							: "Nothing is waiting. Play next and Add to the queue put songs here."}
					</p>
				) : (
					<ol className="space-y-px">
						{shown.map((row, seat) => (
							<WaitingRow
								key={row.key}
								row={row}
								seat={seat}
								order={shownKeys}
								carried={carried === row.key}
								draggable={!touch}
								onPlace={place}
								onNudge={(step) => nudge(row, step)}
							/>
						))}
					</ol>
				)}
				{waiting > DRAWN_AT_MOST && (
					<p className="px-2 pt-1 text-muted-foreground text-xs">
						And {songs(waiting - DRAWN_AT_MOST)} more.
					</p>
				)}
				{waiting > 0 && p.repeat === "all" && (
					<p className="px-2 pt-1 text-muted-foreground text-xs">Then the queue starts over.</p>
				)}
				{p.repeat === "one" && p.current && (
					<p className="px-2 pt-1 text-muted-foreground text-xs">
						This song plays again until Next is pressed.
					</p>
				)}
			</section>
		</div>
	);
}

function SongNames({ track, strong = false }: { track: Track; strong?: boolean }) {
	return (
		<span className="min-w-0 flex-1">
			<span className={cn("block truncate text-sm", strong && "font-medium")}>{track.title}</span>
			<span className="block truncate text-muted-foreground text-xs">{track.artist}</span>
		</span>
	);
}

/** The BPM over the key, the two figures a DJ checks before choosing what plays next. */
function SongFigures({ track }: { track: Track }) {
	if (track.bpm === null && track.key === null) {
		return null;
	}
	return (
		<span className="flex shrink-0 flex-col items-end gap-0.5">
			{track.bpm !== null && (
				<span className="font-mono text-2xs text-muted-foreground tabular-nums">
					{formatBpm(track.bpm)}
				</span>
			)}
			{track.key !== null && <KeyChip musicalKey={track.key} />}
		</span>
	);
}

function WaitingRow({
	row,
	seat,
	order,
	carried,
	draggable,
	onPlace,
	onNudge,
}: {
	row: Row;
	/** Its place among the waiting songs as drawn, shown as a side number. */
	seat: number;
	/** The waiting songs as drawn now, a dragged one already in its new place. */
	order: readonly string[];
	/** Picked up and being moved: it stays dim where it would land. */
	carried: boolean;
	/** Moved with a mouse; a finger scrolls the list instead. */
	draggable: boolean;
	onPlace: (moved: string, target: string, side: "before" | "after") => void;
	onNudge: (step: -1 | 1) => void;
}) {
	const p = usePlayer();
	const { key, at, track } = row;
	const button = useRef<HTMLButtonElement>(null);
	/** Set as the song is moved from the keyboard: the row may be put back in the page, losing focus. */
	const keepFocus = useRef(false);
	useLayoutEffect(() => {
		if (keepFocus.current && at >= 0) {
			keepFocus.current = false;
			button.current?.focus();
		}
	}, [at]);
	const zoneRef = useDropZone({
		aim: (payload, down) => {
			const movedKey = queueKeyOf(payload);
			if (movedKey === null) {
				return null;
			}
			if (movedKey === key) {
				return "hold";
			}
			const side = down < 0.5 ? "before" : "after";
			if (!movesToward(order, movedKey, key, side)) {
				return "hold";
			}
			return { side, mark: "none", verdict: QUIET_MOVE, place: { list: LIST, target: key, side } };
		},
		drop: (payload, side) => {
			const movedKey = queueKeyOf(payload);
			if (movedKey !== null && side !== "into") {
				onPlace(movedKey, key, side);
			}
			return "origin";
		},
	});
	return (
		<li
			ref={zoneRef}
			data-carried={carried}
			className={cn("flex items-center gap-1 rounded-lg pr-1 transition-opacity", ROW_HOVER)}
			onPointerDown={
				draggable
					? (e) =>
							startDrag(e, {
								origin: e.currentTarget,
								face: e.currentTarget,
								payload: () => ({ type: "queue", key }),
							})
					: undefined
			}
		>
			<button
				ref={button}
				type="button"
				aria-label={`Play ${track.title} now`}
				data-hint={draggable ? "Play now. Drag, or press Alt and ↑ or ↓, to move it" : undefined}
				onClick={() => p.jumpTo(at)}
				onKeyDown={(e) => {
					if (e.altKey && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
						e.preventDefault();
						keepFocus.current = true;
						onNudge(e.key === "ArrowUp" ? -1 : 1);
					}
				}}
				className="flex min-w-0 flex-1 items-center gap-2.5 rounded-lg px-2 py-1.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring/60"
			>
				<SideNumber index={seat} className="w-6 shrink-0" />
				<AlbumArt trackId={track.id} className="size-8 shrink-0 rounded" />
				<SongNames track={track} />
				<SongFigures track={track} />
			</button>
			<Button
				variant="ghost"
				size="icon-sm"
				aria-label={`Take ${track.title} out of the queue`}
				data-hint="Take out of the queue"
				onClick={() => p.removeFromQueue(at)}
				className="text-muted-foreground"
			>
				<X />
			</Button>
		</li>
	);
}
