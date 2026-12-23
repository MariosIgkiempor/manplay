import {
	type KeyboardEvent,
	type PointerEvent,
	type Ref,
	useCallback,
	useEffect,
	useRef,
	useState,
} from "react";
import { createPortal } from "react-dom";
import { cn } from "#/lib/utils.ts";

type Pixels = number;

/** A press that travels less than this is a click. */
const DRAG_FROM: Pixels = 3;

/** A pointer on the edge this long rests on it; one on its way across has gone by then. */
const REST_MS = 200;
/** The second press of a double-click comes this soon after the first, this near to it. */
const DOUBLE_CLICK_MS = 500;
const DOUBLE_CLICK_REACH: Pixels = 6;

interface Point {
	x: Pixels;
	y: Pixels;
}

/** What the pointer is doing with the edge. A press on the pill, let go before it drags, folds. */
type Gesture =
	| { kind: "idle" }
	| { kind: "pressed"; onPill: boolean; startX: Pixels; startWidth: Pixels }
	| { kind: "dragging"; startX: Pixels; startWidth: Pixels };

const IDLE: Gesture = { kind: "idle" };

/** A pane that folds away: whether it is folded now, and what folds and unfolds it. */
interface Fold {
	folded: boolean;
	onToggle: () => void;
}

type Side = "left" | "right";

/** `--bend` turns the pill's halves about the round end they share: 1 is a "‹", -1 is a "›". */
const BEND: Record<Side, string> = {
	left: "hover:[--bend:1] group-focus-visible:[--bend:1]",
	right: "hover:[--bend:-1] group-focus-visible:[--bend:-1]",
};

const PILL_HALF =
	"absolute left-1/2 -ml-0.5 h-[26px] w-1 rounded-full bg-foreground transition-[rotate] motion-pop motion-reduce:transition-none";

/** In the gap outside a card's edge. */
const IN_GAP: Record<Side, string> = { left: "-left-2 w-2", right: "-right-2 w-2" };
/** Inside a pane's own edge, as wide as leaves its scrollbar free. */
const INSIDE: Record<Side, string> = { left: "left-0 w-2.5", right: "right-0 w-2.5" };
/** The pill inside a pane: centred in the pane's padding, a little wider than the handle. */
const PILL_INSIDE: Record<Side, string> = { left: "-right-0.5 left-0", right: "-left-0.5 right-0" };

/**
 * Takes the second press of a double-click on the pill. The first one folded the pane and moved the
 * pill away, so the second would land on whatever is there now, a row that opens a page say.
 */
function SecondPressGuard({ at, onDone }: { at: Point; onDone: () => void }) {
	useEffect(() => {
		const timer = setTimeout(onDone, DOUBLE_CLICK_MS);
		return () => clearTimeout(timer);
	}, [onDone]);
	return createPortal(
		<div
			role="presentation"
			className="fixed z-50"
			style={{
				left: at.x - DOUBLE_CLICK_REACH,
				top: at.y - DOUBLE_CLICK_REACH,
				width: 2 * DOUBLE_CLICK_REACH,
				height: 2 * DOUBLE_CLICK_REACH,
			}}
		/>,
		document.body,
	);
}

const isOn = (element: Element | null, e: PointerEvent) =>
	e.target instanceof Node && element !== null && element.contains(e.target);

/** Calls `onRest` once the pointer, seen by `rest` as it moves, has not been `stopResting` a while. */
function useRest(onRest: (() => void) | undefined) {
	const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
	const stopResting = useCallback(() => {
		clearTimeout(timer.current);
		timer.current = undefined;
	}, []);
	const rests = onRest !== undefined;
	// biome-ignore lint/correctness/useExhaustiveDependencies: once rested, the next rest starts over
	useEffect(() => stopResting, [stopResting, rests]);
	const rest = (e: PointerEvent) => {
		if (onRest && e.pointerType !== "touch") {
			timer.current ??= setTimeout(onRest, REST_MS);
		}
	};
	return { rest, stopResting };
}

/** The mark in the middle of the edge: a pill, or while pointed at an arrow to the side it `points`. */
function Pill({
	ref,
	points,
	held,
	className,
}: {
	ref: Ref<HTMLDivElement>;
	points: Side | undefined;
	/** The edge is pressed or dragged. */
	held: boolean;
	className: string;
}) {
	return (
		<div
			ref={ref}
			className={cn("absolute top-1/2 h-12 -translate-y-1/2", points && BEND[points], className)}
		>
			<div
				className={cn(
					"absolute inset-0 translate-x-[calc(var(--bend,0)*-3px)] transition-[opacity,scale,translate] motion-pop motion-reduce:transition-none",
					held
						? "opacity-60"
						: "scale-y-50 opacity-0 group-hover:scale-y-100 group-hover:opacity-35 group-focus-visible:scale-y-100 group-focus-visible:opacity-60",
				)}
			>
				<div
					className={cn(
						PILL_HALF,
						"top-0 origin-[50%_calc(100%-2px)] rotate-[calc(var(--bend,0)*16deg)]",
					)}
				/>
				<div
					className={cn(PILL_HALF, "bottom-0 origin-[50%_2px] rotate-[calc(var(--bend,0)*-16deg)]")}
				/>
			</div>
		</div>
	);
}

/**
 * The draggable edge of a pane: drag to resize, arrow keys to step; the pane says what
 * a double-click does. `edge` is the side of the pane it sits on; dragging towards the pane makes it narrower.
 * `onWidth` gets the raw width, so a caller can treat a drag far below `min` as "collapse". It
 * shows as a pill in the middle of the edge, which for a pane that folds bends into an arrow the
 * way a click on it, or Enter, will move the edge. The pill is a button of its own there: a
 * double-click on it folds once.
 */
export function ResizeHandle({
	edge,
	width,
	min,
	label,
	onWidth,
	onDoubleClick,
	onRest,
	fold,
	inGap = false,
}: {
	edge: Side;
	width: Pixels;
	min: Pixels;
	label: string;
	onWidth: (w: Pixels) => void;
	onDoubleClick: () => void;
	/** The pointer has rested on the edge, off the pill, which is there to be pressed. */
	onRest?: (() => void) | undefined;
	fold?: Fold;
	/** The pane is a card: the handle fills the gap outside its edge instead of lying inside it. */
	inGap?: boolean;
}) {
	const sign = edge === "left" ? -1 : 1;
	const [gesture, setGesture] = useState(IDLE);
	const [foldedAt, setFoldedAt] = useState<Point | null>(null);
	const forgetFold = useCallback(() => setFoldedAt(null), []);
	const pillRef = useRef<HTMLDivElement>(null);
	const { rest, stopResting } = useRest(onRest);
	const dragging = gesture.kind === "dragging";
	useEffect(() => {
		if (!dragging) {
			return;
		}
		document.body.style.cursor = "col-resize";
		return () => {
			document.body.style.cursor = "";
		};
	}, [dragging]);

	const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
		if (e.button !== 0) {
			return;
		}
		e.preventDefault();
		e.currentTarget.setPointerCapture(e.pointerId);
		stopResting();
		const onPill = isOn(pillRef.current, e);
		setGesture({ kind: "pressed", onPill, startX: e.clientX, startWidth: width });
	};
	const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
		if (gesture.kind === "idle") {
			if (isOn(pillRef.current, e)) {
				stopResting();
			} else {
				rest(e);
			}
			return;
		}
		const { startX, startWidth } = gesture;
		const moved = e.clientX - startX;
		if (gesture.kind === "pressed") {
			if (Math.abs(moved) < DRAG_FROM) {
				return;
			}
			setGesture({ kind: "dragging", startX, startWidth });
		}
		onWidth(startWidth + sign * moved);
	};
	const onPointerUp = (e: PointerEvent<HTMLDivElement>) => {
		if (gesture.kind === "pressed" && gesture.onPill && fold) {
			fold.onToggle();
			setFoldedAt({ x: e.clientX, y: e.clientY });
		}
	};
	const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
		const step = e.shiftKey ? 64 : 16;
		if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
			e.preventDefault();
			onWidth(width + sign * (e.key === "ArrowRight" ? step : -step));
		} else if (e.key === "Enter" && fold) {
			e.preventDefault();
			fold.onToggle();
		}
	};
	const inward = edge === "left" ? "right" : "left";
	const foldsTo = fold && (fold.folded ? edge : inward);
	return (
		<>
			{/* biome-ignore lint/a11y/useSemanticElements: a focusable separator is the ARIA pattern for a splitter */}
			<div
				role="separator"
				aria-orientation="vertical"
				aria-label={label}
				aria-valuenow={width}
				aria-valuemin={min}
				tabIndex={0}
				onPointerDown={onPointerDown}
				onPointerMove={onPointerMove}
				onPointerUp={onPointerUp}
				onPointerLeave={stopResting}
				onLostPointerCapture={() => setGesture(IDLE)}
				onKeyDown={onKeyDown}
				onDoubleClick={onDoubleClick}
				className={cn(
					"group absolute inset-y-0 z-20 cursor-col-resize outline-none",
					(inGap ? IN_GAP : INSIDE)[edge],
				)}
			>
				<Pill
					ref={pillRef}
					points={dragging ? undefined : foldsTo}
					held={gesture.kind !== "idle"}
					className={inGap ? "inset-x-0" : PILL_INSIDE[edge]}
				/>
			</div>
			{foldedAt && <SecondPressGuard at={foldedAt} onDone={forgetFold} />}
		</>
	);
}
