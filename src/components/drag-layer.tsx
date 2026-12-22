import { Ban, File as FileIcon, Folder } from "lucide-react";
import { type ReactNode, useLayoutEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { CURRENT_ROW } from "#/components/sidebar-row.ts";
import { Disc } from "#/components/vinyl/disc.tsx";
import {
	type DragSnapshot,
	type DropVerdict,
	type FilesDrag,
	finishDrag,
	onDragPointer,
	type Point,
	type SongsDrag,
	takesIn,
	useDragSnapshot,
} from "#/lib/drag-drop.ts";
import { ghostEnd, ghostFlight, PICK_UP_FRAMES } from "#/lib/drag-motion.ts";
import { popMotion, reducedMotion, TRAVEL_MOTION } from "#/lib/motion.ts";
import { cn } from "#/lib/utils.ts";

/** What a copied row must not keep: being a drop zone, carried, aimed at. */
const LIVE_ATTRIBUTES = [
	"id",
	"data-drop-zone",
	"data-carried",
	"data-drop-mark",
	"data-drop-verdict",
	"data-drop-side",
];

/** `face` copied to be drawn on the card, without what made it a live row. */
function copyOf(face: HTMLElement): Node {
	const copy = face.cloneNode(true);
	if (copy instanceof HTMLElement) {
		for (const element of [copy, ...copy.querySelectorAll("*")]) {
			for (const name of LIVE_ATTRIBUTES) {
				element.removeAttribute(name);
			}
			element.classList.remove(CURRENT_ROW);
		}
	}
	return copy;
}

/** A ghost's face for a row lifted out of its list: a copy of the row itself, as wide as it was. */
function RowFace({ face, width }: { face: HTMLElement; width: number }) {
	const card = useRef<HTMLDivElement>(null);
	useLayoutEffect(() => {
		card.current?.replaceChildren(copyOf(face));
	}, [face]);
	return (
		<div
			ref={card}
			// A list's row is copied without its list. Under a finger nothing shows through it.
			className="card-surface box-content list-none text-sm pointer-coarse:overflow-hidden opacity-90 pointer-coarse:opacity-100"
			style={{ width }}
		/>
	);
}

/**
 * A card of what is carried, as a pile with how many when there are several: the one look of
 * everything dragged that is not a copy of its own row.
 */
function Pile({ count, children }: { count: number; children: ReactNode }) {
	return (
		<div className="relative w-60">
			{count > 2 && (
				<div className="card-surface absolute inset-0 translate-x-1.5 translate-y-2 rotate-[4deg]" />
			)}
			{count > 1 && (
				<div className="card-surface absolute inset-0 translate-x-0.5 translate-y-1 -rotate-[2deg]" />
			)}
			<div className="card-surface relative flex items-center gap-2.5 p-2">{children}</div>
			{count > 1 && (
				<span className="-top-2 -right-2 absolute min-w-5 rounded-full bg-primary px-1.5 text-center font-semibold text-2xs text-primary-foreground tabular-nums leading-5 shadow-sm">
					{count.toLocaleString()}
				</span>
			)}
		</div>
	);
}

/** The two lines of a pile's card: what is carried, and whose it is. */
function PileLines({ title, subtitle }: { title: string; subtitle: string }) {
	return (
		<div className="min-w-0 flex-1">
			<div className="truncate font-medium text-sm">{title}</div>
			{subtitle !== "" && <div className="truncate text-muted-foreground text-xs">{subtitle}</div>}
		</div>
	);
}

/**
 * A ghost's face for songs: the record held (its label the cover) and the names of what is
 * carried. Over a place that takes them, the slipmat turns under the record.
 */
function SongsFace({ payload, onMat }: { payload: SongsDrag; onMat: boolean }) {
	return (
		<Pile count={payload.tracks.length}>
			<div className="relative size-9 shrink-0">
				{onMat && (
					<span className="vinyl-slipmat absolute -inset-1.5 rounded-full border border-primary/60 border-dashed" />
				)}
				<Disc
					label={payload.coverTrackId === null ? "cut" : { cover: payload.coverTrackId }}
					className="size-9"
				/>
			</div>
			<PileLines title={payload.title} subtitle={payload.subtitle} />
		</Pile>
	);
}

/** A ghost's face for rows of a file pane: the first one's icon and name. */
function FilesFace({ payload }: { payload: FilesDrag }) {
	const first = payload.items[0];
	const Icon = first?.isDir ? Folder : FileIcon;
	return (
		<Pile count={payload.items.length}>
			<Icon
				className={cn(
					"mx-1 size-5 shrink-0",
					first?.isDir ? "text-primary" : "text-muted-foreground",
				)}
			/>
			<PileLines title={first?.name ?? ""} subtitle="" />
		</Pile>
	);
}

/** What a drop where the card is now would do; it pops in afresh each time that changes. */
function VerdictPill({ verdict }: { verdict: DropVerdict | null }) {
	const pill = useRef<HTMLDivElement>(null);
	const text = verdict === null ? null : verdict.accepts ? verdict.verb : verdict.reason;
	useLayoutEffect(() => {
		if (text !== null && !reducedMotion()) {
			pill.current?.animate(
				[
					{ opacity: 0, scale: "0.9" },
					{ opacity: 1, scale: "1" },
				],
				popMotion(),
			);
		}
	}, [text]);
	if (verdict === null || text === null || text === "") {
		return null;
	}
	return (
		<div
			ref={pill}
			className={cn(
				"mt-2 flex w-max max-w-72 items-center gap-1.5 rounded-full px-2.5 py-1 font-medium text-xs shadow-md [&_svg]:size-3.5 [&_svg]:shrink-0",
				verdict.accepts
					? "bg-primary text-primary-foreground"
					: "card-surface text-muted-foreground",
			)}
		>
			{!verdict.accepts && <Ban />}
			<span className="truncate">{text}</span>
		</div>
	);
}

const at = (point: Point) => `${point.x}px ${point.y}px`;

/** What `drag` shows on its ghost. */
function faceOf(drag: DragSnapshot): ReactNode {
	if (drag.payload.type === "songs") {
		const onMat = drag.phase.kind === "dragging" && takesIn(drag.aim);
		return <SongsFace payload={drag.payload} onMat={onMat} />;
	}
	if (drag.payload.type === "files") {
		return <FilesFace payload={drag.payload} />;
	}
	return drag.face === null ? null : (
		<RowFace face={drag.face} width={drag.face.getBoundingClientRect().width} />
	);
}

/**
 * What follows the pointer during a drag, whatever is on it (`children`, its face): picked up,
 * held and let go the one way of `drag-motion.ts`, with what a drop would do said under it.
 */
function Ghost({ drag, children }: { drag: DragSnapshot; children: ReactNode }) {
	const outer = useRef<HTMLDivElement>(null);
	const face = useRef<HTMLDivElement>(null);
	const place = useRef<Point>({ x: drag.origin.left, y: drag.origin.top });
	const phase = drag.phase;

	// Follows the pointer while dragging; once let go, it flies on its own.
	useLayoutEffect(() => {
		if (phase.kind !== "dragging") {
			return;
		}
		return onDragPointer((pointer) => {
			place.current = { x: pointer.x - drag.grab.x, y: pointer.y - drag.grab.y };
			if (outer.current) {
				outer.current.style.translate = at(place.current);
			}
		});
	}, [phase.kind, drag.grab]);

	useLayoutEffect(() => {
		if (!reducedMotion()) {
			face.current?.animate(PICK_UP_FRAMES, { ...popMotion(), fill: "forwards" });
		}
	}, []);

	// Let go: into the target, or home.
	useLayoutEffect(() => {
		const held = face.current;
		const box = outer.current;
		if (phase.kind === "dragging" || held === null || box === null) {
			return;
		}
		if (reducedMotion()) {
			finishDrag();
			return;
		}
		const { to, frames } = ghostFlight(ghostEnd(phase, drag.origin), {
			width: held.offsetWidth,
			height: held.offsetHeight,
		});
		const flight = box.animate([{ translate: at(place.current) }, { translate: at(to) }], {
			...TRAVEL_MOTION,
			fill: "forwards",
		});
		held.animate(frames, { ...TRAVEL_MOTION, fill: "forwards" });
		flight.onfinish = finishDrag;
		return () => {
			flight.onfinish = null;
		};
	}, [phase, drag.origin]);

	return (
		<div
			ref={outer}
			className="pointer-events-none fixed top-0 left-0 z-[200] will-change-transform"
			style={{ translate: at(place.current) }}
			aria-hidden="true"
		>
			<div ref={face} className="w-max">
				{children}
			</div>
			{phase.kind === "dragging" && <VerdictPill verdict={drag.aim?.verdict ?? null} />}
		</div>
	);
}

/**
 * Draws what is being dragged inside the app (`drag-drop.ts`), over everything: it follows the
 * pointer, says what a drop would do, and flies into its target or back where it came from.
 */
export function DragLayer() {
	const drag = useDragSnapshot();
	if (drag === null) {
		return null;
	}
	return createPortal(<Ghost drag={drag}>{faceOf(drag)}</Ghost>, document.body);
}
