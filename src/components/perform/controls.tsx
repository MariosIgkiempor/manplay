import { type KeyboardEvent, type PointerEvent, type ReactNode, useRef, useState } from "react";
import type { ControlPosition, PerformState } from "#/lib/api.ts";
import {
	faderPosition,
	keyedPosition,
	knobAngle,
	knobDragged,
	spokenPosition,
} from "#/lib/perform-controls.ts";
import { usePerformReports } from "#/lib/perform-feed.ts";
import { cn } from "#/lib/utils.ts";

/**
 * The mixer's and the decks' knobs, faders and meters. Each shows the engine's value, so a turn on
 * the controller turns it on the screen too; while a pointer drags one, it shows where the pointer
 * put it, so the engine's reports do not pull it back mid-drag.
 */

/** What a knob or fader shows: the pointer's value while dragged, else the engine's. */
function useHeld(value: number) {
	const [held, setHeld] = useState<number | null>(null);
	return { shown: held ?? value, held, setHeld };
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

/**
 * A knob: drag up or down to turn it (⇧ for finer), double-click to put it back in the centre,
 * arrow keys to step.
 */
export function Knob({
	label,
	short,
	value,
	onChange,
	centred = true,
	size = "md",
	tint,
	disabled = false,
}: {
	label: string;
	/** What is printed under it, as on the hardware. */
	short: string;
	value: number;
	onChange: (position: ControlPosition) => void;
	/** The centre is its resting place (an equaliser band, the filter); else it rests at 0. */
	centred?: boolean;
	size?: "sm" | "md";
	/** The colour of the arc from its resting place, for the filter. */
	tint?: string;
	disabled?: boolean;
}) {
	const { shown, held, setHeld } = useHeld(value);
	const send = useSend(onChange);
	const drag = useRef<{ y: number; from: number } | null>(null);
	const rest = centred ? 0.5 : 0;
	const update = (next: ControlPosition) => {
		setHeld(next);
		send(next);
	};
	const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
		if (disabled || e.button !== 0) {
			return;
		}
		e.currentTarget.setPointerCapture(e.pointerId);
		e.currentTarget.focus();
		drag.current = { y: e.clientY, from: shown };
		setHeld(shown);
	};
	const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
		const from = drag.current;
		if (from) {
			update(knobDragged(from.from, from.y - e.clientY, e.shiftKey));
		}
	};
	const onPointerEnd = () => {
		drag.current = null;
		setHeld(null);
	};
	const dial = size === "sm" ? 26 : 32;
	const radius = dial / 2 - 2;
	const arc = arcPath(dial / 2, radius, rest, shown);
	return (
		<div className="flex flex-col items-center gap-0.5">
			<div
				role="slider"
				tabIndex={disabled ? -1 : 0}
				aria-label={label}
				aria-disabled={disabled ? true : undefined}
				aria-valuemin={0}
				aria-valuemax={100}
				aria-valuenow={Math.round(shown * 100)}
				aria-valuetext={spokenPosition(shown, centred)}
				aria-orientation="vertical"
				data-hint={label}
				onPointerDown={onPointerDown}
				onPointerMove={onPointerMove}
				onPointerUp={onPointerEnd}
				onPointerCancel={onPointerEnd}
				onDoubleClick={() => !disabled && update(rest as ControlPosition)}
				onKeyDown={disabled ? undefined : keyHandler(shown, rest, update)}
				className={cn(
					"relative grid touch-none cursor-ns-resize place-items-center rounded-full",
					SLIDER_FOCUS,
					disabled && "cursor-default opacity-40",
				)}
				style={{ width: dial, height: dial }}
			>
				<svg aria-hidden="true" viewBox={`0 0 ${dial} ${dial}`} className="absolute inset-0">
					<circle
						cx={dial / 2}
						cy={dial / 2}
						r={radius}
						className="fill-neutral-800 stroke-white/10"
						strokeWidth={2}
					/>
					{arc && (
						<path
							d={arc}
							fill="none"
							strokeWidth={2}
							strokeLinecap="round"
							className={held === null ? "stroke-primary/80" : "stroke-primary"}
							style={tint ? { stroke: tint } : undefined}
						/>
					)}
				</svg>
				<span
					aria-hidden="true"
					className="absolute inset-[5px] rounded-full bg-neutral-700 shadow-[inset_0_1px_0_0_oklch(1_0_0/12%)]"
					style={{ transform: `rotate(${knobAngle(shown)}deg)` }}
				>
					<span className="absolute top-0.5 left-1/2 h-[38%] w-0.5 -translate-x-1/2 rounded-full bg-neutral-100" />
				</span>
			</div>
			<span aria-hidden="true" className="font-medium text-[0.625rem] text-neutral-400 uppercase">
				{short}
			</span>
		</div>
	);
}

/** The arc from the knob's resting place to its value, along the ring; null when they meet. */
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

/**
 * A fader: press or drag along it, double-click for its resting place, arrow keys to step. The
 * cap moves by `transform` only.
 */
export function Fader({
	label,
	value,
	onChange,
	orientation,
	rest,
	className,
	marks,
	disabled = false,
}: {
	label: string;
	value: number;
	onChange: (position: ControlPosition) => void;
	orientation: "vertical" | "horizontal";
	/** Where a double-click puts it. */
	rest: number;
	/** The track's size. */
	className?: string;
	/** Something drawn along the track, behind the cap (the tempo slider's centre line). */
	marks?: ReactNode;
	disabled?: boolean;
}) {
	const { shown, held, setHeld } = useHeld(value);
	const send = useSend(onChange);
	const vertical = orientation === "vertical";
	const update = (next: ControlPosition) => {
		setHeld(next);
		send(next);
	};
	const at = (e: PointerEvent<HTMLDivElement>) => {
		const box = e.currentTarget.getBoundingClientRect();
		return faderPosition(
			vertical
				? { start: box.top + CAP_INSET, length: box.height - 2 * CAP_INSET }
				: { start: box.left + CAP_INSET, length: box.width - 2 * CAP_INSET },
			vertical ? e.clientY : e.clientX,
			vertical,
		);
	};
	return (
		<div
			role="slider"
			tabIndex={disabled ? -1 : 0}
			aria-label={label}
			aria-disabled={disabled ? true : undefined}
			aria-orientation={orientation}
			aria-valuemin={0}
			aria-valuemax={100}
			aria-valuenow={Math.round(shown * 100)}
			aria-valuetext={spokenPosition(shown, rest === 0.5)}
			data-hint={label}
			onPointerDown={(e) => {
				if (disabled || e.button !== 0) {
					return;
				}
				e.currentTarget.setPointerCapture(e.pointerId);
				e.currentTarget.focus();
				update(at(e));
			}}
			onPointerMove={(e) => {
				if (e.currentTarget.hasPointerCapture(e.pointerId)) {
					update(at(e));
				}
			}}
			onPointerUp={() => setHeld(null)}
			onPointerCancel={() => setHeld(null)}
			onDoubleClick={() => !disabled && update(rest as ControlPosition)}
			onKeyDown={disabled ? undefined : keyHandler(shown, rest, update)}
			className={cn(
				"relative shrink-0 touch-none rounded-sm",
				vertical ? "cursor-ns-resize" : "cursor-ew-resize",
				SLIDER_FOCUS,
				disabled && "cursor-default opacity-40",
				className,
			)}
		>
			<span
				aria-hidden="true"
				className={cn(
					"absolute rounded-full bg-black/70 shadow-[inset_0_1px_2px_0_oklch(0_0_0/60%)]",
					vertical
						? "inset-y-1.5 left-1/2 w-1 -translate-x-1/2"
						: "inset-x-1.5 top-1/2 h-1 -translate-y-1/2",
				)}
			/>
			{marks}
			{/* A layer the length of the cap's travel, moved along it; the cap sits at its start. */}
			<span
				aria-hidden="true"
				className={cn(
					"pointer-events-none absolute",
					vertical ? "inset-x-0 inset-y-1.5" : "inset-x-1.5 inset-y-0",
				)}
				style={{
					transform: vertical ? `translateY(${(1 - shown) * 100}%)` : `translateX(${shown * 100}%)`,
				}}
			>
				<span
					className={cn(
						"absolute rounded-[3px] border border-white/15 bg-neutral-300 shadow-md",
						vertical
							? "top-0 left-1/2 h-3 w-[calc(100%-2px)] max-w-8 -translate-x-1/2 -translate-y-1/2"
							: "top-1/2 left-0 h-[calc(100%-2px)] max-h-7 w-3 -translate-x-1/2 -translate-y-1/2",
						held !== null && "bg-white",
					)}
				>
					<span
						className={cn(
							"absolute bg-neutral-900",
							vertical
								? "inset-x-1 top-1/2 h-px -translate-y-1/2"
								: "inset-y-1 left-1/2 w-px -translate-x-1/2",
						)}
					/>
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
 * A level meter: green, then amber, then red at the top for clipping. It follows each report
 * without drawing the page again, by scaling a cover off the unlit part.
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
				"relative block w-1.5 overflow-hidden rounded-[2px] bg-[linear-gradient(to_top,#22c55e_0%,#22c55e_62%,#f59e0b_80%,#ef4444_94%)]",
				className,
			)}
		>
			<span
				ref={cover}
				className="absolute inset-0 origin-top bg-neutral-900"
				style={{ transform: "scaleY(1)" }}
			/>
		</span>
	);
}

/** A square button on the decks and the mixer, lit while its state is on. */
export function DeckKey({
	label,
	hint,
	on,
	tone = "primary",
	disabled = false,
	onPress,
	onRelease,
	className,
	children,
}: {
	label: string;
	/** Hover text when the label alone would not say it. */
	hint?: string;
	/** Lit or not, for a button that stays on; none for one that only acts. */
	on?: boolean | undefined;
	/** The colour it lights in. */
	tone?: "primary" | "cue" | "loop" | "sync";
	disabled?: boolean;
	/** Pointer down (or Enter and Space): a press, as a controller's button sends. */
	onPress: () => void;
	/** Pointer up, for buttons whose release does something (CUE, hot cues). */
	onRelease?: () => void;
	className?: string;
	children: ReactNode;
}) {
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
			data-hint={hint ?? label}
			data-tone={tone}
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
				"grid h-7 min-w-7 select-none place-items-center rounded-md border border-white/10 bg-white/[0.06] px-1.5 font-semibold text-[0.6875rem] text-neutral-300 tracking-wide press-squash",
				"outline-none hover:bg-white/10 hover:text-neutral-50 focus-visible:ring-2 focus-visible:ring-ring/60 disabled:opacity-35 [&_svg]:size-3.5",
				"data-[tone=primary]:aria-pressed:border-primary/70 data-[tone=primary]:aria-pressed:bg-primary/25 data-[tone=primary]:aria-pressed:text-primary",
				"data-[tone=cue]:aria-pressed:border-[#f5a623]/70 data-[tone=cue]:aria-pressed:bg-[#f5a623]/20 data-[tone=cue]:aria-pressed:text-[#f5a623]",
				"data-[tone=loop]:aria-pressed:border-[#22c55e]/70 data-[tone=loop]:aria-pressed:bg-[#22c55e]/20 data-[tone=loop]:aria-pressed:text-[#4ade80]",
				"data-[tone=sync]:aria-pressed:border-sky-400/70 data-[tone=sync]:aria-pressed:bg-sky-400/20 data-[tone=sync]:aria-pressed:text-sky-300",
				className,
			)}
		>
			{children}
		</button>
	);
}
