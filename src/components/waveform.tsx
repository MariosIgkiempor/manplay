import { type PointerEvent, type RefObject, useCallback, useEffect, useRef } from "react";
import type { LoopRegion, TrackAnalysis } from "#/lib/api.ts";
import { CUE_COLORS, type Cue, PAD_LETTERS } from "#/lib/cues.ts";
import { seekSeconds } from "#/lib/seek-position.ts";
import { createSmoothClock, type SmoothClock, tick } from "#/lib/smooth-clock.ts";
import type { ResolvedTheme } from "#/lib/theme.ts";
import { type SongHand, useScrub } from "#/lib/use-scrub.ts";
import { useResolvedTheme } from "#/lib/use-theme.ts";
import { cn } from "#/lib/utils.ts";
import {
	type DetailLook,
	drawDetail,
	drawOverview,
	drawTimeline,
	playheadPixel,
	renderOverview,
	renderTimeline,
	type WaveformTheme,
	waveformTheme,
} from "#/lib/waveform-draw.ts";
import { clampZoom, wheelZoom } from "#/lib/waveform-zoom.ts";

/** Seconds shown either side of the playhead in the scrolling view, like a CDJ's zoom. */
const WINDOW = 4;

/** A press on the seek bar that moves less than this many pixels is a click, not a drag. */
const DRAG_FROM = 3;

/** A canvas's size in device pixels, and how many of them make a CSS pixel. */
interface CanvasSize {
	w: number;
	h: number;
	scale: number;
}

type Draw = (ctx: CanvasRenderingContext2D, size: CanvasSize) => void;

/** Everything a picture is made of besides the canvas's size: from the same, the same pixels. */
type MadeOf = (size: CanvasSize) => readonly unknown[];

/** A picture as it was drawn; without `from` it is never told to be the same as another. */
interface Picture {
	size: CanvasSize;
	from: readonly unknown[] | undefined;
}

const samePicture = (a: Picture | null, b: Picture): boolean =>
	b.from !== undefined &&
	a?.size === b.size &&
	b.from.every((part, i) => Object.is(part, a.from?.[i]));

/**
 * A canvas kept at its box's size in device pixels. `paint` draws into it, unless `madeOf` says the
 * picture on it is the same one. The box is measured when it changes size, not on every paint:
 * asking a canvas its size each frame makes the page lay itself out each frame.
 */
function useCanvas() {
	const ref = useRef<HTMLCanvasElement>(null);
	const last = useRef<{ draw: Draw; madeOf: MadeOf | undefined } | null>(null);
	const size = useRef<CanvasSize | null>(null);
	const shown = useRef<Picture | null>(null);
	const paint = useCallback((draw: Draw, madeOf?: MadeOf) => {
		last.current = { draw, madeOf };
		const canvas = ref.current;
		const ctx = canvas?.getContext("2d");
		if (!canvas || !ctx) {
			return;
		}
		size.current ??= measure(canvas);
		const { w, h } = size.current;
		if (w === 0 || h === 0) {
			return;
		}
		const picture = { size: size.current, from: madeOf?.(size.current) };
		if (samePicture(shown.current, picture)) {
			return;
		}
		shown.current = picture;
		if (canvas.width !== w || canvas.height !== h) {
			canvas.width = w;
			canvas.height = h;
		}
		ctx.clearRect(0, 0, w, h);
		draw(ctx, size.current);
	}, []);
	useEffect(() => {
		const canvas = ref.current;
		if (!canvas) {
			return;
		}
		const observer = new ResizeObserver(() => {
			size.current = measure(canvas);
			if (last.current) {
				paint(last.current.draw, last.current.madeOf);
			}
		});
		observer.observe(canvas);
		return () => observer.disconnect();
	}, [paint]);
	return { ref, paint };
}

function measure(canvas: HTMLCanvasElement): CanvasSize {
	const scale = window.devicePixelRatio || 1;
	return {
		w: Math.round(canvas.clientWidth * scale),
		h: Math.round(canvas.clientHeight * scale),
		scale,
	};
}

/**
 * Runs `frame` after every render (a render is how a new song, zoom, cue or position arrives),
 * and on every animation frame while `running`.
 */
function useFrames(frame: () => void, running: boolean) {
	const latest = useRef(frame);
	latest.current = frame;
	useEffect(() => {
		latest.current();
	});
	useEffect(() => {
		if (!running) {
			return;
		}
		let id = requestAnimationFrame(function loop() {
			latest.current();
			id = requestAnimationFrame(loop);
		});
		return () => cancelAnimationFrame(id);
	}, [running]);
}

/**
 * The theme's waveform colours for the canvas in `ref`, read from the page again only when the
 * look changes (light, dark), never per frame.
 */
function useWaveformTheme(ref: RefObject<HTMLCanvasElement | null>): () => WaveformTheme | null {
	const appearance = useResolvedTheme();
	const kept = useRef<{ appearance: ResolvedTheme; theme: WaveformTheme } | null>(null);
	return () => {
		const canvas = ref.current;
		if (canvas && kept.current?.appearance !== appearance) {
			kept.current = { appearance, theme: waveformTheme(canvas) };
		}
		return kept.current?.theme ?? null;
	};
}

/** A seek bar's bars, drawn once per song, size and theme: dim (to play) and lit (played). */
interface SeekBars {
	detail: readonly number[];
	theme: WaveformTheme;
	dim: HTMLCanvasElement;
	lit: HTMLCanvasElement;
}

function renderBars(
	analysis: TrackAnalysis,
	size: { w: number; h: number; scale: number },
	quiet: boolean,
	theme: WaveformTheme,
): SeekBars {
	const { w, h, scale } = size;
	return {
		detail: analysis.detail,
		theme,
		dim: quiet
			? renderTimeline(analysis, w, h, scale, theme.inkSolid)
			: renderOverview(analysis, w, h, theme.ink),
		lit: quiet
			? renderTimeline(analysis, w, h, scale, theme.accent)
			: renderOverview(analysis, w, h, theme.played),
	};
}

/**
 * The hot cues over the quiet seek bar: a line in each cue's own colour, with its pad letter
 * (A, B, C...) on a flag at the top. They let presses through to the bar under them.
 */
function CueMarks({ cues, length }: { cues: readonly Cue[]; length: number }) {
	if (length <= 0) {
		return null;
	}
	return cues.map((cue) => {
		if (cue.slot === null || cue.start > length) {
			return null;
		}
		const background = cue.color || CUE_COLORS[0].hex;
		return (
			<span
				key={cue.slot}
				aria-hidden="true"
				className="pointer-events-none absolute -top-0.5 -bottom-0.5 w-0.5 rounded-full"
				style={{ left: `min(${(cue.start / length) * 100}%, 100% - 2px)`, background }}
			>
				<span
					className="absolute top-0 left-0 rounded-xs px-0.75 font-mono font-semibold text-3xs text-black/85 leading-3"
					style={{ background }}
				>
					{PAD_LETTERS[cue.slot] ?? ""}
				</span>
			</span>
		);
	});
}

/**
 * The whole track: the played part in the accent, the rest in the ink, dimmed. Click or drag to
 * seek. While `running` the playhead follows `position` every frame.
 */
export function WaveformSeek({
	analysis,
	position,
	speed,
	running,
	duration,
	disabled,
	hand,
	cues,
	loop = null,
	quiet = false,
	className,
}: {
	analysis: TrackAnalysis;
	/** Seconds; read every frame. */
	position: () => number;
	/** How fast the song moves by itself, 1 its own speed; read every frame. */
	speed: () => number;
	running: boolean;
	duration: number;
	disabled: boolean;
	hand: SongHand;
	cues?: readonly Cue[];
	/** A loop to mark on the deck's colours (not the quiet look). */
	loop?: LoopRegion | null;
	/**
	 * The player bar's look: slim mirrored bars in one colour instead of the deck's colours, with
	 * the hot cues as lettered flags.
	 */
	quiet?: boolean;
	className?: string;
}) {
	const length = duration > 0 ? duration : analysis.duration;
	const { ref, paint } = useCanvas();
	const colours = useWaveformTheme(ref);
	const clock = useRef<SmoothClock>(createSmoothClock(position(), performance.now()));
	// The bars only change with the song, the size or the theme, so they are drawn once and copied.
	const bars = useRef<SeekBars | null>(null);
	useFrames(() => {
		const now = tick(clock.current, position(), performance.now(), running ? speed() : 0);
		const theme = colours();
		if (!theme) {
			return;
		}
		const played = length > 0 ? now / length : 0;
		paint(
			(ctx, size) => {
				const kept = bars.current;
				const fresh =
					kept?.detail === analysis.detail &&
					kept.theme === theme &&
					kept.dim.width === size.w &&
					kept.dim.height === size.h
						? kept
						: renderBars(analysis, size, quiet, theme);
				bars.current = fresh;
				if (quiet) {
					drawTimeline(ctx, size, fresh.dim, fresh.lit, played, theme.inkSolid);
				} else {
					drawOverview(ctx, size, theme, fresh.dim, fresh.lit, played, length, cues, loop);
				}
			},
			// A song moves the playhead a pixel only every few frames.
			({ w }) => [playheadPixel(played, w), analysis.detail, theme, length, cues, loop, quiet],
		);
	}, running);
	// Pointer seeks are mapped here, edge to edge; the range input still handles the keyboard.
	const under = (e: PointerEvent<HTMLInputElement>) =>
		seekSeconds(e.clientX, e.currentTarget.getBoundingClientRect(), length);
	const { scrubTo, letGo } = useScrub(hand);
	const press = useRef<{ x: number; dragged: boolean } | null>(null);
	return (
		<div className={cn("relative h-8 flex-1", className)}>
			<canvas ref={ref} className="pointer-events-none absolute inset-0 size-full" />
			{quiet && cues && <CueMarks cues={cues} length={length} />}
			<input
				type="range"
				aria-label="Seek"
				className="absolute inset-0 size-full cursor-pointer touch-none opacity-0"
				onPointerDown={(e) => {
					if (disabled || e.button !== 0) return;
					e.preventDefault();
					e.currentTarget.focus();
					hand.moveTo(under(e));
					press.current = { x: e.clientX, dragged: false };
					e.currentTarget.setPointerCapture(e.pointerId);
				}}
				onPointerMove={(e) => {
					const pressed = press.current;
					if (!pressed) return;
					pressed.dragged ||= Math.abs(e.clientX - pressed.x) >= DRAG_FROM;
					if (pressed.dragged) scrubTo(under(e), clock.current.shown);
				}}
				onLostPointerCapture={() => {
					press.current = null;
					letGo();
				}}
				min={0}
				max={length > 0 ? length : 0}
				step={0.1}
				value={Math.min(position(), length || 0)}
				disabled={disabled}
				onChange={(e) => hand.moveTo(Number(e.target.value))}
			/>
		</div>
	);
}

/** WebKit's trackpad gesture event (pinch), which carries a cumulative `scale`. */
interface GestureEvent extends UIEvent {
	scale: number;
}

/**
 * Pinch-to-zoom on the canvas. WebKit (the macOS app) reports a pinch as gesture events with a
 * scale; Chromium-based webviews as a wheel event with ⌃ held. Both stop the page zooming too.
 */
function usePinch(
	ref: RefObject<HTMLCanvasElement | null>,
	onZoom: ((next: (window: number) => number) => void) | undefined,
) {
	const latest = useRef(onZoom);
	latest.current = onZoom;
	const enabled = onZoom !== undefined;
	useEffect(() => {
		const canvas = ref.current;
		if (!(canvas && enabled)) {
			return;
		}
		let last = 1;
		const onWheel = (e: WheelEvent) => {
			if (e.ctrlKey) {
				e.preventDefault();
				latest.current?.((w) => wheelZoom(w, e.deltaY));
			}
		};
		const onStart = (e: Event) => {
			e.preventDefault();
			last = 1;
		};
		const onChange = (e: Event) => {
			e.preventDefault();
			const scale = (e as GestureEvent).scale;
			if (scale > 0) {
				// Spreading the fingers (scale above 1) zooms in: a shorter window.
				const by = last / scale;
				last = scale;
				latest.current?.((w) => clampZoom(w * by));
			}
		};
		canvas.addEventListener("wheel", onWheel, { passive: false });
		canvas.addEventListener("gesturestart", onStart);
		canvas.addEventListener("gesturechange", onChange);
		return () => {
			canvas.removeEventListener("wheel", onWheel);
			canvas.removeEventListener("gesturestart", onStart);
			canvas.removeEventListener("gesturechange", onChange);
		};
	}, [ref, enabled]);
}

/**
 * The few seconds around a position with the beat grid, on a transparent ground. While `running`
 * it redraws every frame from `position`, smoothed so it glides; otherwise whenever its inputs
 * change. With `hand`, dragging moves the song (left drags later, like moving a record).
 */
export function WaveformDetail({
	analysis,
	position,
	speed,
	running,
	window = WINDOW,
	hand,
	cues,
	loop = null,
	onZoom,
	look,
	className,
}: {
	analysis: TrackAnalysis;
	/** Seconds; read every frame. */
	position: () => number;
	/** How fast the song moves by itself, 1 its own speed; read every frame. */
	speed: () => number;
	running: boolean;
	/** How it is drawn; the app's own look when not given. */
	look?: DetailLook;
	/** Seconds shown either side of the centre. */
	window?: number;
	hand?: SongHand;
	cues?: readonly Cue[];
	/** A loop to draw under the waveform. */
	loop?: LoopRegion | null;
	/**
	 * Pinching on a trackpad (or ⌃-scrolling): the new `window` from the old one. Without it the
	 * gesture is left to the page.
	 */
	onZoom?: (next: (window: number) => number) => void;
	className?: string;
}) {
	const { ref, paint } = useCanvas();
	const colours = useWaveformTheme(ref);
	usePinch(ref, onZoom);
	const clock = useRef<SmoothClock>(createSmoothClock(position(), performance.now()));
	const { scrubTo, letGo } = useScrub(hand);
	/** Where the pointer was pressed, and the place shown when it first moved. */
	const drag = useRef<{ x: number; from: number | null } | null>(null);
	useFrames(() => {
		const now = tick(clock.current, position(), performance.now(), running ? speed() : 0);
		const theme = colours();
		if (theme) {
			paint((ctx, size) => drawDetail(ctx, size, theme, analysis, now, window, cues, loop, look));
		}
	}, running);

	const onPointerDown = (e: PointerEvent<HTMLCanvasElement>) => {
		if (!hand) {
			return;
		}
		e.currentTarget.setPointerCapture(e.pointerId);
		drag.current = { x: e.clientX, from: null };
	};
	const onPointerMove = (e: PointerEvent<HTMLCanvasElement>) => {
		const d = drag.current;
		if (!d || (d.from === null && e.clientX === d.x)) {
			return;
		}
		d.from ??= clock.current.shown;
		const perPixel = (2 * window) / e.currentTarget.clientWidth;
		const to = d.from - (e.clientX - d.x) * perPixel;
		scrubTo(Math.max(0, Math.min(analysis.duration, to)), d.from);
	};

	return (
		<canvas
			ref={ref}
			role="img"
			aria-label="Waveform and beat grid"
			className={cn("h-14 w-full", hand && "cursor-grab active:cursor-grabbing", className)}
			onPointerDown={onPointerDown}
			onPointerMove={onPointerMove}
			onLostPointerCapture={() => {
				drag.current = null;
				letGo();
			}}
		/>
	);
}
