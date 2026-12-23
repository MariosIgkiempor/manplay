import {
	type KeyboardEvent,
	type PointerEvent,
	type ReactNode,
	useEffect,
	useRef,
	useState,
} from "react";
import { ShortcutCap } from "#/components/perform/shortcut-cap.tsx";
import type { ControlPosition, PerformState } from "#/lib/api.ts";
import { KEY, KEY_GROUP, LIT } from "#/lib/deck-look.ts";
import {
	faderPosition,
	keyedPosition,
	knobAngle,
	knobDragged,
	spokenPosition,
} from "#/lib/perform-controls.ts";
import { usePerformReports } from "#/lib/perform-feed.ts";
import type { ShortcutId } from "#/lib/shortcuts.ts";
import { type TourTarget, tourTarget } from "#/lib/tutorial-script.ts";
import { keyHint, useShortcutLabel } from "#/lib/use-shortcuts.ts";
import { useWheelTurn } from "#/lib/use-wheel-turn.ts";
import { cn } from "#/lib/utils.ts";

/**
 * The decks' and the mixer's controls, in the app's own look: keys in framed groups like the
 * app's segmented buttons, and one knob and one fader drawn like its sliders (a quiet track, the
 * value in the accent colour, a cap in the text colour). Each shows the engine's value, so a turn
 * on the controller turns it on the screen too, put there with each report (the reports are its
 * motion); while a pointer drags one, it follows the pointer at once and the engine's reports do
 * not pull it back mid-drag.
 */

/** How close the engine's report must come to a value the page sent to have caught up with it. */
const CAUGHT_UP = 0.001;

/** A value the page set a knob or fader to, and whether the pointer still drags it. */
interface Held {
	value: number;
	dragging: boolean;
}

/**
 * What a knob or fader shows: the value the page set it to, from the pointer or a key, until the
 * engine's reports catch up with it (a drag holds it until released), then the engine's again. So
 * it neither falls back to an older report when let go nor stops following the controller.
 */
function useHeld(value: number) {
	const [held, setHeld] = useState<Held | null>(null);
	const caughtUp = held !== null && !held.dragging && Math.abs(value - held.value) < CAUGHT_UP;
	useEffect(() => {
		if (caughtUp) {
			setHeld(null);
		}
	}, [caughtUp]);
	const holding = held !== null && !caughtUp;
	return {
		shown: holding ? held.value : value,
		/** Set to `next` by the page; `dragging` while the pointer holds it. */
		hold: (next: number, dragging: boolean) => setHeld({ value: next, dragging }),
		/** The pointer let go: shown as set until the engine reports it. */
		letGo: () => setHeld((was) => (was === null ? null : { ...was, dragging: false })),
		/** Back to the engine's value, as when the control loses focus. */
		drop: () => setHeld(null),
	};
}

/** Sends `next` unless it is what was sent last, so a drag that does not move sends nothing. */
function useSend(onChange: (position: ControlPosition) => void) {
	const last = useRef<number | null>(null);
	return (next: ControlPosition) => {
		if (last.current !== next) {
			last.current = next;
			onChange(next);
		}
	};
}

/** The keys a knob or fader takes: arrows step, Page Up and Down step further, Enter centres. */
function keyHandler(value: number, centre: number, send: (next: ControlPosition) => void) {
	return (e: KeyboardEvent<HTMLElement>) => {
		const next = keyedPosition(value, e.key, centre);
		if (next !== null) {
			e.preventDefault();
			e.stopPropagation();
			send(next);
		}
	};
}

const SLIDER_FOCUS = "outline-none focus-visible:ring-2 focus-visible:ring-ring/60";

/** The diameter of every knob, in pixels. */
const DIAL = 30;
const RING = DIAL / 2 - 2;

/**
 * A knob: drag up or down or scroll to turn it (⇧ for finer), double-click to put it back where it rests,
 * arrow keys to step.
 */
export function Knob({
	label,
	hint,
	caption,
	value,
	onChange,
	centred = true,
	disabled = false,
}: {
	label: string;
	/** Hover text when the label alone would not say it, such as the controller's name for it. */
	hint?: string;
	/** The word under it. */
	caption: string;
	value: number;
	onChange: (position: ControlPosition) => void;
	/** The centre is its resting place (an equaliser band, the filter); else it rests at 0. */
	centred?: boolean;
	disabled?: boolean;
}) {
	const { shown, hold, letGo, drop } = useHeld(value);
	const send = useSend(onChange);
	const drag = useRef<{ y: number; from: number } | null>(null);
	const rest = centred ? 0.5 : 0;
	const update = (next: ControlPosition) => {
		hold(next, drag.current !== null);
		send(next);
	};
	const wheel = useWheelTurn(shown, update, disabled);
	const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
		if (disabled || e.button !== 0) {
			return;
		}
		e.currentTarget.setPointerCapture(e.pointerId);
		e.currentTarget.focus();
		drag.current = { y: e.clientY, from: shown };
		hold(shown, true);
	};
	const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
		const from = drag.current;
		if (from) {
			update(knobDragged(from.from, from.y - e.clientY, e.shiftKey));
		}
	};
	const onPointerEnd = () => {
		drag.current = null;
		letGo();
	};
	const arc = arcPath(DIAL / 2, RING, rest, shown);
	return (
		<div className="flex flex-col items-center gap-0.5">
			<div
				ref={wheel}
				role="slider"
				tabIndex={disabled ? -1 : 0}
				aria-label={label}
				aria-disabled={disabled ? true : undefined}
				aria-valuemin={0}
				aria-valuemax={100}
				aria-valuenow={Math.round(shown * 100)}
				aria-valuetext={spokenPosition(shown, centred)}
				aria-orientation="vertical"
				data-hint={hint ?? label}
				onPointerDown={onPointerDown}
				onPointerMove={onPointerMove}
				onPointerUp={onPointerEnd}
				onPointerCancel={onPointerEnd}
				onDoubleClick={() => !disabled && update(rest as ControlPosition)}
				onKeyDown={disabled ? undefined : keyHandler(shown, rest, update)}
				onBlur={drop}
				className={cn(
					"relative grid size-[26px] touch-none cursor-ns-resize place-items-center rounded-full",
					SLIDER_FOCUS,
					disabled && "cursor-default opacity-40",
				)}
			>
				<svg aria-hidden="true" viewBox={`0 0 ${DIAL} ${DIAL}`} className="absolute inset-0">
					<path
						d={arcPath(DIAL / 2, RING, 0, 1) ?? ""}
						fill="none"
						strokeWidth={2.5}
						strokeLinecap="round"
						className="stroke-foreground/12"
					/>
					{arc && (
						<path
							d={arc}
							fill="none"
							strokeWidth={2.5}
							strokeLinecap="round"
							className="stroke-primary"
						/>
					)}
				</svg>
				<span
					aria-hidden="true"
					className="absolute inset-[5px] rounded-full border border-foreground/15 bg-card shadow-sm"
					style={{ transform: `rotate(${knobAngle(shown)}deg)` }}
				>
					<span className="absolute top-0.5 left-1/2 h-[42%] w-0.5 -translate-x-1/2 rounded-full bg-foreground" />
				</span>
			</div>
			<span aria-hidden="true" className="text-2xs text-muted-foreground leading-none">
				{caption}
			</span>
		</div>
	);
}

/** The arc from `from` to `to` along a knob's ring; null when they meet. */
function arcPath(c: number, r: number, from: number, to: number): string | null {
	if (Math.abs(to - from) < 0.005) {
		return null;
	}
	const point = (value: number) => {
		const radians = ((knobAngle(value) - 90) * Math.PI) / 180;
		return `${(c + r * Math.cos(radians)).toFixed(2)} ${(c + r * Math.sin(radians)).toFixed(2)}`;
	};
	const [start, end] = to > from ? [from, to] : [to, from];
	const large = (end - start) * 270 > 180 ? 1 : 0;
	return `M ${point(start)} A ${r} ${r} 0 ${large} 1 ${point(end)}`;
}

/** How far in from each end of a fader its cap stops, in pixels: Tailwind's 1.5. */
const CAP_INSET = 6;

type Orientation = "vertical" | "horizontal";

/** A fader's parts laid along each way it can run. */
interface FaderShape {
	cursor: string;
	track: string;
	/** The fill from the centre. */
	fill: string;
	centre: string;
	/** The cap's travel. */
	travel: string;
	cap: string;
	notch: string;
	/** The fill at `share` of its reach from the centre; negative turns it over to the other side. */
	reach: (share: number) => string;
	/** The cap at `value`. */
	place: (value: number) => string;
	/** Where along the track a pointer is, in pixels, and the track's span. */
	along: (
		box: DOMRect,
		e: PointerEvent<HTMLElement>,
	) => { start: number; length: number; at: number };
}

const FADER_SHAPES: Record<Orientation, FaderShape> = {
	vertical: {
		cursor: "cursor-ns-resize",
		track: "inset-y-1.5 left-1/2 w-1 -translate-x-1/2",
		fill: "inset-x-0 top-0 bottom-1/2 origin-bottom",
		centre: "inset-x-1 top-1/2 h-px -translate-y-1/2",
		travel: "inset-x-0 inset-y-1.5",
		cap: "top-0 left-1/2 h-2.5 w-[calc(100%-4px)] max-w-6 -translate-x-1/2 -translate-y-1/2",
		notch: "h-px w-2.5",
		reach: (share) => `scaleY(${share})`,
		place: (value) => `translateY(${(1 - value) * 100}%)`,
		along: (box, e) => ({
			start: box.top + CAP_INSET,
			length: box.height - 2 * CAP_INSET,
			at: e.clientY,
		}),
	},
	horizontal: {
		cursor: "cursor-ew-resize",
		track: "inset-x-1.5 top-1/2 h-1 -translate-y-1/2",
		fill: "inset-y-0 right-0 left-1/2 origin-left",
		centre: "inset-y-1 left-1/2 w-px -translate-x-1/2",
		travel: "inset-x-1.5 inset-y-0",
		cap: "top-1/2 left-0 h-[calc(100%-4px)] max-h-6 w-2.5 -translate-x-1/2 -translate-y-1/2",
		notch: "h-2.5 w-px",
		reach: (share) => `scaleX(${share})`,
		place: (value) => `translateX(${value * 100}%)`,
		along: (box, e) => ({
			start: box.left + CAP_INSET,
			length: box.width - 2 * CAP_INSET,
			at: e.clientX,
		}),
	},
};

/**
 * A fader: press or drag along it, or scroll (⇧ for finer), double-click for its resting place, arrow keys to step. One
 * that rests in its centre (tempo, crossfader) fills in the accent colour from there, as a knob's
 * arc does. The cap and the fill move by `transform` only.
 */
export function Fader({
	label,
	hint,
	value,
	onChange,
	orientation,
	rest,
	className,
	disabled = false,
}: {
	label: string;
	/** Hover text when the label alone would not say it, such as the controller's name for it. */
	hint?: string;
	value: number;
	onChange: (position: ControlPosition) => void;
	orientation: Orientation;
	/** Where a double-click puts it. */
	rest: number;
	/** The track's size. */
	className?: string;
	disabled?: boolean;
}) {
	const { shown, hold, letGo, drop } = useHeld(value);
	const send = useSend(onChange);
	const shape = FADER_SHAPES[orientation];
	const centred = rest === 0.5;
	const update = (next: ControlPosition, dragging = false) => {
		hold(next, dragging);
		send(next);
	};
	const wheel = useWheelTurn(shown, update, disabled);
	const at = (e: PointerEvent<HTMLDivElement>) => {
		const { start, length, at: pointer } = shape.along(e.currentTarget.getBoundingClientRect(), e);
		return faderPosition({ start, length }, pointer, orientation === "vertical");
	};
	return (
		<div
			ref={wheel}
			role="slider"
			tabIndex={disabled ? -1 : 0}
			aria-label={label}
			aria-disabled={disabled ? true : undefined}
			aria-orientation={orientation}
			aria-valuemin={0}
			aria-valuemax={100}
			aria-valuenow={Math.round(shown * 100)}
			aria-valuetext={spokenPosition(shown, centred)}
			data-hint={hint ?? label}
			onPointerDown={(e) => {
				if (disabled || e.button !== 0) {
					return;
				}
				e.currentTarget.setPointerCapture(e.pointerId);
				e.currentTarget.focus();
				update(at(e), true);
			}}
			onPointerMove={(e) => {
				if (e.currentTarget.hasPointerCapture(e.pointerId)) {
					update(at(e), true);
				}
			}}
			onPointerUp={letGo}
			onPointerCancel={letGo}
			onDoubleClick={() => !disabled && update(rest as ControlPosition)}
			onKeyDown={disabled ? undefined : keyHandler(shown, rest, update)}
			onBlur={drop}
			className={cn(
				// Clipped so the cap's travel layer, moved its own length, never makes the page scroll.
				"relative shrink-0 touch-none overflow-clip rounded-md",
				shape.cursor,
				SLIDER_FOCUS,
				disabled && "cursor-default opacity-40",
				className,
			)}
		>
			<span
				aria-hidden="true"
				className={cn("absolute overflow-hidden rounded-full bg-foreground/12", shape.track)}
			>
				{centred && (
					<span
						className={cn("absolute bg-primary", shape.fill)}
						style={{ transform: shape.reach((shown - 0.5) * 2) }}
					/>
				)}
			</span>
			{centred && (
				<span aria-hidden="true" className={cn("absolute bg-foreground/25", shape.centre)} />
			)}
			{/* A layer the length of the cap's travel, moved along it; the cap sits at its start. */}
			<span
				aria-hidden="true"
				className={cn("pointer-events-none absolute", shape.travel)}
				style={{ transform: shape.place(shown) }}
			>
				<span
					className={cn(
						"absolute grid place-items-center rounded-full bg-foreground shadow-sm",
						shape.cap,
					)}
				>
					<span className={cn("bg-background/70", shape.notch)} />
				</span>
			</span>
		</div>
	);
}

/** How far up a meter lights for a level: about a decibel scale, so quiet parts still move it. */
function lit(level: number): number {
	return Math.min(1, Math.sqrt(Math.max(0, level)));
}

/**
 * A level meter: the success colour, then the warning colour, then the destructive one at the
 * top for clipping. It follows each report without drawing the page again, by scaling a cover in
 * the track's colour off the unlit part.
 */
export function LevelMeter({
	read,
	label,
	className,
}: {
	read: (state: PerformState) => number;
	label: string;
	className?: string;
}) {
	const cover = useRef<HTMLSpanElement>(null);
	usePerformReports((state) => {
		const element = cover.current;
		if (element) {
			element.style.transform = `scaleY(${1 - lit(read(state))})`;
		}
	});
	return (
		<span
			role="img"
			aria-label={label}
			className={cn(
				"relative block w-1 overflow-hidden rounded-full bg-[linear-gradient(to_top,var(--success)_0%,var(--success)_62%,var(--warning)_80%,var(--destructive)_94%)]",
				className,
			)}
		>
			<span
				ref={cover}
				className="absolute inset-0 origin-top bg-muted"
				style={{ transform: "scaleY(1)" }}
			/>
		</span>
	);
}

/**
 * Keys that belong together (play and cue, the loop's, the beat loops), framed as one, like the
 * app's segmented buttons. A lone key is a group of one.
 */
export function KeyGroup({
	label,
	className,
	children,
}: {
	/** What the keys are, when they choose one thing between them. */
	label?: string;
	className?: string;
	children: ReactNode;
}) {
	return (
		// Only a group that chooses one thing is named to a screen reader; the rest is just a frame.
		label === undefined ? (
			<div className={cn(KEY_GROUP, className)}>{children}</div>
		) : (
			<fieldset aria-label={label} className={cn(KEY_GROUP, className)}>
				{children}
			</fieldset>
		)
	);
}

/**
 * A key on the decks and the mixer, in a `KeyGroup`. One that stays on lights in the accent colour
 * and pops as it lights.
 */
export function DeckKey({
	label,
	hint,
	shortcut,
	on,
	disabled = false,
	onPress,
	onRelease,
	tour,
	className,
	children,
}: {
	label: string;
	/** Hover text when the label alone would not say it. */
	hint?: string;
	/** Its key on the keyboard, added to the hover text and, when the view shows them, under it. */
	shortcut?: ShortcutId | undefined;
	/** Lit or not, for a key that stays on; none for one that only acts. */
	on?: boolean | undefined;
	disabled?: boolean;
	/** Pointer down (or Enter and Space): a press, as a controller's button sends. */
	onPress: () => void;
	/** Pointer up, for keys whose release does something (Cue, hot cues). */
	onRelease?: () => void;
	/** Its name to the tutorial, for a key the tutorial has pressed. */
	tour?: TourTarget | undefined;
	className?: string;
	children: ReactNode;
}) {
	const key = keyHint(useShortcutLabel(shortcut ?? null));
	const pressed = useRef(false);
	const release = () => {
		if (pressed.current) {
			pressed.current = false;
			onRelease?.();
		}
	};
	return (
		<button
			type="button"
			aria-label={label}
			aria-pressed={on}
			data-hint={`${hint ?? label}${key}`}
			{...(tour === undefined ? {} : tourTarget(tour))}
			disabled={disabled}
			onPointerDown={(e) => {
				if (e.button !== 0) {
					return;
				}
				e.currentTarget.setPointerCapture(e.pointerId);
				pressed.current = true;
				onPress();
			}}
			onPointerUp={release}
			onPointerCancel={release}
			onKeyDown={(e) => {
				if ((e.key === "Enter" || e.key === " ") && !e.repeat) {
					e.preventDefault();
					pressed.current = true;
					onPress();
				}
			}}
			onKeyUp={(e) => {
				if (e.key === "Enter" || e.key === " ") {
					release();
				}
			}}
			className={cn(
				KEY,
				LIT,
				// As tall as the tallest key of its group, which is one with its shortcut under it.
				"min-h-6 min-w-7 flex-col gap-0 self-stretch px-1.5 font-medium text-xs [&_svg]:size-3.5",
				shortcut !== undefined && "py-0.5",
				className,
			)}
		>
			<span className="flex h-4 items-center gap-1">{children}</span>
			{shortcut !== undefined && <ShortcutCap shortcut={shortcut} />}
		</button>
	);
}
