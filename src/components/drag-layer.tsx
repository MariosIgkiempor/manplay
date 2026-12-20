import { Ban } from "lucide-react";
import { type ReactNode, useLayoutEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { CURRENT_ROW } from "#/components/sidebar-row.ts";
import { Disc } from "#/components/vinyl/disc.tsx";
import {
	type DragPayload,
	type DragSnapshot,
	type DropVerdict,
	finishDrag,
	onDragPointer,
	type Point,
	useDragSnapshot,
} from "#/lib/drag-drop.ts";
import { popMotion, reducedMotion, TRAVEL_MOTION } from "#/lib/motion.ts";
import { cn } from "#/lib/utils.ts";

/** How small a card of songs gets as it drops into its target. */
const LANDED_SCALE = 0.3;
/** How small a card of songs gets as it goes back where it came from. */
const RETURNED_SCALE = 0.8;
/** How much a picked-up row grows as it lifts off the sidebar. */
const LIFTED_SCALE = 1.03;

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

/**
 * A sidebar row lifted out of its list, as wide as it was: a copy of the row itself, so nothing
 * on it moves as it is picked up.
 */
function RowCard({ face, width }: { face: HTMLElement; width: number }) {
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
 * Songs on a small card: the record held (its label the cover) and the names of what is carried,
 * a pile when there are several. Over a place that takes them, the slipmat turns under the record.
 */
function SongsCard({
	payload,
	onMat,
}: {
	payload: Extract<DragPayload, { type: "songs" }>;
	onMat: boolean;
}) {
	const count = payload.tracks.length;
	return (
		<div className="relative w-60">
			{count > 2 && (
				<div className="card-surface absolute inset-0 translate-x-1.5 translate-y-2 rotate-[4deg]" />
			)}
			{count > 1 && (
				<div className="card-surface absolute inset-0 translate-x-0.5 translate-y-1 -rotate-[2deg]" />
			)}
			<div className="card-surface relative flex items-center gap-2.5 p-2">
				<div className="relative size-9 shrink-0">
					{onMat && (
						<span className="vinyl-slipmat absolute -inset-1.5 rounded-full border border-primary/60 border-dashed" />
					)}
					<Disc
						label={payload.coverTrackId === null ? "cut" : { cover: payload.coverTrackId }}
						className="size-9"
					/>
				</div>
				<div className="min-w-0 flex-1">
					<div className="truncate font-medium text-sm">{payload.title}</div>
					{payload.subtitle !== "" && (
						<div className="truncate text-muted-foreground text-xs">{payload.subtitle}</div>
					)}
				</div>
			</div>
			{count > 1 && (
				<span className="-top-2 -right-2 absolute min-w-5 rounded-full bg-primary px-1.5 text-center font-semibold text-2xs text-primary-foreground tabular-nums leading-5 shadow-sm">
					{count.toLocaleString()}
				</span>
			)}
		</div>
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

/** A dropped card's flight: where it goes, and how it changes on the way. */
interface Flight {
	end: Point;
	card: Keyframe[];
}

/**
 * Where the card of `drag` flies once dropped, from a card of `size`: a picked-up row back into
 * its row (in its new place, or its old one), growing back to size and fading as it settles in;
 * a card of songs into the middle of its target, shrinking away, or back where it came from.
 */
function flightOf(drag: DragSnapshot, size: DOMRect): Flight {
	const phase = drag.phase;
	const into = phase.kind === "landing" ? phase.into : drag.origin;
	if (drag.look === "row" && (phase.kind !== "landing" || phase.landing === "origin")) {
		return {
			end: { x: into.left, y: into.top },
			card: [
				{ scale: String(LIFTED_SCALE), opacity: 1 },
				{ scale: "1", opacity: 1, offset: 0.7 },
				{ scale: "1", opacity: 0 },
			],
		};
	}
	const shrink = phase.kind === "landing" ? LANDED_SCALE : RETURNED_SCALE;
	return {
		end: {
			x: into.left + into.width / 2 - size.width / 2,
			y: into.top + into.height / 2 - size.height / 2,
		},
		card: [
			{ scale: "1", opacity: 1 },
			{ scale: String(shrink), opacity: 0 },
		],
	};
}

function Card({ drag }: { drag: DragSnapshot }) {
	const outer = useRef<HTMLDivElement>(null);
	const inner = useRef<HTMLDivElement>(null);
	const place = useRef<Point>({ x: drag.origin.left, y: drag.origin.top });
	const phase = drag.phase;
	const row = drag.look === "row";

	// Follows the pointer while dragging; once dropped, it flies on its own.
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

	// Picked up: a row lifts off its list, a card of songs pops out under the pointer.
	// biome-ignore lint/correctness/useExhaustiveDependencies: once, as the drag starts
	useLayoutEffect(() => {
		if (reducedMotion()) {
			return;
		}
		inner.current?.animate(
			row
				? [{ scale: "1" }, { scale: String(LIFTED_SCALE) }]
				: [
						{ scale: "0.6", opacity: 0 },
						{ scale: "1", opacity: 1 },
					],
			{ ...popMotion(), fill: "forwards" },
		);
	}, []);

	// Dropped: into the target, or back to where it came from.
	useLayoutEffect(() => {
		const card = inner.current;
		const box = outer.current;
		if (phase.kind === "dragging" || card === null || box === null) {
			return;
		}
		if (reducedMotion()) {
			finishDrag();
			return;
		}
		const { end, card: frames } = flightOf(drag, card.getBoundingClientRect());
		const flight = box.animate([{ translate: at(place.current) }, { translate: at(end) }], {
			...TRAVEL_MOTION,
			fill: "forwards",
		});
		card.animate(frames, { ...TRAVEL_MOTION, fill: "forwards" });
		flight.onfinish = finishDrag;
		return () => {
			flight.onfinish = null;
		};
	}, [phase, drag]);

	let content: ReactNode = null;
	if (drag.payload.type === "songs") {
		const aim = drag.aim;
		const onMat = phase.kind === "dragging" && aim?.mark === "row" && aim.verdict.accepts;
		content = <SongsCard payload={drag.payload} onMat={onMat} />;
	} else if (drag.face !== null) {
		content = <RowCard face={drag.face} width={drag.face.getBoundingClientRect().width} />;
	}
	return (
		<div
			ref={outer}
			className="pointer-events-none fixed top-0 left-0 z-[200] will-change-transform"
			style={{ translate: at(place.current) }}
			aria-hidden="true"
		>
			<div ref={inner} className={row ? "origin-top-left" : "origin-[14px_12px]"}>
				{content}
				{phase.kind === "dragging" && <VerdictPill verdict={drag.aim?.verdict ?? null} />}
			</div>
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
	return createPortal(<Card drag={drag} />, document.body);
}
