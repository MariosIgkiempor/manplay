import type { LoopRegion, TrackAnalysis } from "#/lib/api.ts";
import { type Cue, MEMORY_COLOR, PAD_LETTERS, START_COLOR } from "#/lib/cues.ts";
import {
	type Beat,
	barsBetween,
	beatsBetween,
	columnsOf,
	levelFills,
	overview,
	type Rgb,
	rgba,
} from "#/lib/waveform.ts";

/**
 * Everything a waveform is drawn in, made from the theme's text colour (the ink) and its accent:
 * the song in the ink, what has played and the playhead in the accent, the beat grid in quiet
 * tones of the ink. Made once per theme, so a frame only picks fills out of it.
 */
export interface WaveformTheme {
	/** The bars still to play, one fill per whiteness level. */
	ink: readonly string[];
	/** The bars that have played. */
	played: readonly string[];
	/**
	 * The scrolling view's fills: the ink's levels, then the accent's, fainter, for the half that
	 * has played; it draws both each frame.
	 */
	columns: readonly string[];
	/** The quiet timeline's bars, and its playhead. */
	inkSolid: string;
	/** The quiet timeline's played bars, the playhead and the loop's edges. */
	accent: string;
	beat: string;
	downbeat: string;
	beatLine: string;
	downbeatLine: string;
	barNumber: string;
	/** Before the song starts and after it ends. */
	outside: string;
	loop: string;
	/** A loop the song has left. */
	loopLeft: string;
	loopEdgeLeft: string;
}

/** How strong the played half of the scrolling view is, so the half to come leads the eye. */
const PLAYED_DETAIL = 0.5;

/** What the theme's colours read as when the page has no stylesheet (tests, a failed load). */
const FALLBACK_INK: Rgb = { r: 33, g: 34, b: 37 };
const FALLBACK_ACCENT: Rgb = { r: 196, g: 74, b: 33 };

/** The theme's waveform colours from its ink and accent. */
export function makeWaveformTheme(ink: Rgb, accent: Rgb): WaveformTheme {
	const inkFills = levelFills(ink);
	const playedFills = levelFills(accent);
	return {
		ink: inkFills,
		played: playedFills,
		columns: [...inkFills, ...levelFills(accent, PLAYED_DETAIL)],
		inkSolid: rgba(ink, 1),
		accent: rgba(accent, 1),
		beat: rgba(ink, 0.32),
		downbeat: rgba(ink, 0.7),
		beatLine: rgba(ink, 0.05),
		downbeatLine: rgba(ink, 0.13),
		barNumber: rgba(ink, 0.5),
		outside: rgba(ink, 0.04),
		loop: rgba(accent, 0.16),
		loopLeft: rgba(ink, 0.06),
		loopEdgeLeft: rgba(ink, 0.35),
	};
}

const themes = new Map<string, WaveformTheme>();

/**
 * The waveform colours of the theme `element` is drawn in. Asking for the page's styles costs a
 * layout, so this is for when the theme changes, never for each frame; one theme's colours are
 * made once and shared.
 */
export function waveformTheme(element: Element): WaveformTheme {
	const style = getComputedStyle(element);
	const ink = style.getPropertyValue("--foreground").trim();
	const accent = style.getPropertyValue("--primary").trim();
	const key = `${ink}|${accent}`;
	let theme = themes.get(key);
	if (!theme) {
		theme = makeWaveformTheme(toRgb(ink, FALLBACK_INK), toRgb(accent, FALLBACK_ACCENT));
		themes.set(key, theme);
	}
	return theme;
}

/**
 * A CSS colour (the theme's are `oklch(…)`) as red, green and blue, read back from one pixel
 * painted in it: the canvas understands what CSS does, and the fills made from the answer are
 * the plain `rgba()` it draws fastest.
 */
function toRgb(colour: string, fallback: Rgb): Rgb {
	if (colour === "") {
		return fallback;
	}
	const ctx = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
	if (!ctx) {
		return fallback;
	}
	ctx.fillStyle = colour;
	ctx.fillRect(0, 0, 1, 1);
	const [r = fallback.r, g = fallback.g, b = fallback.b] = ctx.getImageData(0, 0, 1, 1).data;
	return { r, g, b };
}

/** How much of the unplayed part of the overview shows. */
const UNPLAYED = 0.5;
/** The share of the height the loudest column fills, leaving the beat ticks a lane each side. */
const WAVE_HEIGHT = 0.76;

/**
 * The whole track as bars from the bottom in `fills` (one per whiteness level), on a canvas of
 * its own. It only changes with the track, the size or the theme, so it is drawn once (in the ink,
 * and again in the accent for the played part) and copied each frame.
 */
export function renderOverview(
	analysis: TrackAnalysis,
	w: number,
	h: number,
	fills: readonly string[],
): HTMLCanvasElement {
	const canvas = document.createElement("canvas");
	canvas.width = w;
	canvas.height = h;
	const ctx = canvas.getContext("2d");
	if (!ctx) {
		return canvas;
	}
	const bar = Math.max(1, Math.round(w / 400));
	const gap = bar > 2 ? 1 : 0;
	const cols = overview(analysis.detail, Math.floor(w / bar));
	// Scaled to the loudest slice so the bar is filled; the drive keeps rekordbox's scale.
	const top = Math.max(1e-6, ...cols.map((c) => c.height));
	cols.forEach((c, i) => {
		const height = Math.max(1, (c.height / top) * h);
		ctx.fillStyle = fills[Math.round(c.white * (fills.length - 1))] ?? "";
		ctx.fillRect(i * bar, h - height, Math.max(1, bar - gap), height);
	});
	return canvas;
}

/**
 * The player bar's quiet timeline: thin bars mirrored about the middle in one colour, `tint`,
 * on a canvas of its own. Drawn twice, dim and lit, so the played part can light up.
 */
export function renderTimeline(
	analysis: TrackAnalysis,
	w: number,
	h: number,
	scale: number,
	tint: string,
): HTMLCanvasElement {
	const canvas = document.createElement("canvas");
	canvas.width = w;
	canvas.height = h;
	const ctx = canvas.getContext("2d");
	if (!ctx) {
		return canvas;
	}
	const bar = Math.max(1, Math.round(2 * scale));
	const step = bar + Math.max(1, Math.round(scale));
	const cols = overview(analysis.detail, Math.floor(w / step));
	const top = Math.max(1e-6, ...cols.map((c) => c.height));
	ctx.fillStyle = tint;
	cols.forEach((c, i) => {
		const height = Math.max(bar, (c.height / top) * h * 0.9);
		ctx.fillRect(i * step, (h - height) / 2, bar, height);
	});
	return canvas;
}

/** How bright the part still to play is on the quiet timeline. */
const TIMELINE_UNPLAYED = 0.28;

/** The quiet timeline: dim bars, the played part in the accent colour, a slim playhead. */
export function drawTimeline(
	ctx: CanvasRenderingContext2D,
	size: { w: number; h: number; scale: number },
	dim: CanvasImageSource,
	lit: CanvasImageSource,
	played: number,
	playheadColour: string,
) {
	const { w, h, scale } = size;
	const at = Math.round(Math.max(0, Math.min(1, played)) * w);
	ctx.globalAlpha = TIMELINE_UNPLAYED;
	ctx.drawImage(dim, 0, 0);
	ctx.globalAlpha = 1;
	if (at > 0) {
		ctx.clearRect(0, 0, at, h);
		ctx.drawImage(lit, 0, 0, at, h, 0, 0, at, h);
	}
	const line = Math.max(1, Math.round(1.5 * scale));
	ctx.globalAlpha = 0.85;
	ctx.fillStyle = playheadColour;
	ctx.fillRect(at - line / 2, h * 0.1, line, h * 0.8);
	ctx.globalAlpha = 1;
}

/**
 * A loop as a band between two edges, from `x` to `x + width` device pixels: in the accent while
 * the song goes round it, grey once it was left.
 */
function drawLoopBand(
	ctx: CanvasRenderingContext2D,
	{ h, scale }: { h: number; scale: number },
	theme: WaveformTheme,
	x: number,
	width: number,
	active: boolean,
) {
	const edge = Math.max(1, Math.round(1.5 * scale));
	ctx.fillStyle = active ? theme.loop : theme.loopLeft;
	ctx.fillRect(x, 0, width, h);
	ctx.fillStyle = active ? theme.accent : theme.loopEdgeLeft;
	ctx.fillRect(x - edge / 2, 0, edge, h);
	ctx.fillRect(x + width - edge / 2, 0, edge, h);
}

/**
 * The overview: the part before `played` (0–1) from `lit`, the rest from `dim` and faded, then
 * the loop, cue pins and the playhead.
 */
export function drawOverview(
	ctx: CanvasRenderingContext2D,
	size: { w: number; h: number; scale: number },
	theme: WaveformTheme,
	dim: CanvasImageSource,
	lit: CanvasImageSource,
	played: number,
	duration: number,
	cues: readonly Cue[] = [],
	loop: LoopRegion | null = null,
) {
	const { w, h, scale } = size;
	const at = Math.round(Math.max(0, Math.min(1, played)) * w);
	ctx.globalAlpha = UNPLAYED;
	ctx.drawImage(dim, 0, 0);
	ctx.globalAlpha = 1;
	if (at > 0) {
		ctx.clearRect(0, 0, at, h);
		ctx.drawImage(lit, 0, 0, at, h, 0, 0, at, h);
	}
	if (loop && duration > 0) {
		const x = (loop.start / duration) * w;
		drawLoopBand(
			ctx,
			size,
			theme,
			x,
			Math.max(scale, ((loop.end - loop.start) / duration) * w),
			loop.active,
		);
	}
	drawCuePins(ctx, size, duration, cues);
	const line = Math.max(2, Math.round(1.5 * scale));
	ctx.fillStyle = theme.accent;
	ctx.fillRect(at - line / 2, 0, line, h);
}

/** Cue pins across the whole track: hot cues full height, memory cues a notch at the top, the
 * start cue a pin from the bottom. */
function drawCuePins(
	ctx: CanvasRenderingContext2D,
	{ w, h, scale }: { w: number; h: number; scale: number },
	length: number,
	cues: readonly Cue[],
) {
	if (length <= 0) {
		return;
	}
	const pin = Math.max(2, Math.round(scale));
	for (const c of cues) {
		const x = Math.round((c.start / length) * w) - pin / 2;
		if (c.main) {
			ctx.fillStyle = START_COLOR;
			ctx.fillRect(x, h * 0.55, pin, h * 0.45);
		} else {
			ctx.fillStyle = c.slot === null ? MEMORY_COLOR : c.color || "#28e214";
			ctx.fillRect(x, 0, pin, c.slot === null ? h * 0.3 : h);
		}
	}
}

/** What the scrolling view shows: its size in device pixels and the stretch of time across it. */
interface View {
	w: number;
	h: number;
	/** Device pixels to a CSS pixel, so lines and text are the same size on any screen. */
	scale: number;
	/** Seconds at the left edge. */
	from: number;
	/** Seconds to a device pixel. */
	perPixel: number;
}

/** Cue markers in the scrolling view: a lettered flag per hot cue, a red notch per memory cue. */
function drawCues(ctx: CanvasRenderingContext2D, view: View, cues: readonly Cue[]) {
	const { w, h, scale } = view;
	const flag = Math.round(15 * scale);
	const line = 1.5 * scale;
	ctx.font = `600 ${Math.round(flag * 0.72)}px ui-sans-serif, system-ui, sans-serif`;
	ctx.textAlign = "center";
	ctx.textBaseline = "middle";
	for (const c of cues) {
		const x = (c.start - view.from) / view.perPixel;
		if (x < -flag * 2 || x > w + flag * 2) {
			continue;
		}
		if (c.main) {
			// rekordbox's main cue: an orange triangle on the bottom edge.
			ctx.fillStyle = START_COLOR;
			ctx.beginPath();
			ctx.moveTo(x - flag * 0.6, h);
			ctx.lineTo(x + flag * 0.6, h);
			ctx.lineTo(x, h - flag * 0.9);
			ctx.fill();
			ctx.fillRect(x - line / 2, 0, line, h);
			continue;
		}
		if (c.slot === null) {
			ctx.fillStyle = MEMORY_COLOR;
			ctx.beginPath();
			ctx.moveTo(x - flag * 0.5, 0);
			ctx.lineTo(x + flag * 0.5, 0);
			ctx.lineTo(x, flag * 0.8);
			ctx.fill();
			ctx.fillRect(x - line / 2, 0, line, h);
			continue;
		}
		ctx.fillStyle = c.color || "#28e214";
		ctx.fillRect(x - line / 2, 0, line, h);
		ctx.fillRect(x - line / 2, 0, flag * 1.15, flag);
		ctx.fillStyle = "rgba(0, 0, 0, 0.85)";
		ctx.fillText(PAD_LETTERS[c.slot] ?? "", x + flag * 0.55, flag / 2 + scale * 0.5);
	}
}

/**
 * The waveform's bars at their exact (fractional) places, so the picture slides smoothly instead
 * of re-sampling different columns into each pixel every frame.
 */
function drawColumns(
	ctx: CanvasRenderingContext2D,
	view: View,
	analysis: TrackAnalysis,
	theme: WaveformTheme,
) {
	const { w, h, from, perPixel } = view;
	const slot = 1 / (analysis.rate * perPixel);
	const group = Math.max(1, Math.ceil(1 / slot));
	const bars = barsBetween(
		columnsOf(analysis.detail),
		Math.floor(from * analysis.rate),
		Math.ceil((from + w * perPixel) * analysis.rate),
		group,
	);
	// Bars a little wider than their slot overlap instead of leaving hairline gaps.
	const drawn = slot * group + 0.5;
	const mid = h / 2;
	const reach = (h * WAVE_HEIGHT) / 2;
	// Bars of one colour are drawn together: setting a fill colour costs more than a bar. Those
	// left of the playhead have played and take the accent, after the ink's levels.
	const levels = theme.ink.length;
	const fills = theme.columns;
	const byFill = fills.map((): number[] => []);
	const playhead = w / 2;
	for (const bar of bars) {
		const x = (bar.index / analysis.rate - from) / perPixel;
		byFill[bar.white + (x < playhead ? levels : 0)]?.push(x, bar.height * reach);
	}
	byFill.forEach((rects, fill) => {
		ctx.fillStyle = fills[fill] ?? "";
		for (let at = 0; at < rects.length; at += 2) {
			const half = Math.max(0.5, rects[at + 1] ?? 0);
			ctx.fillRect(rects[at] ?? 0, mid - half, drawn, half * 2);
		}
	});
}

/** The stretches before the song starts and after it ends, a shade apart from the song itself. */
function drawOutside(
	ctx: CanvasRenderingContext2D,
	view: View,
	theme: WaveformTheme,
	duration: number,
) {
	const { w, h, from, perPixel } = view;
	const start = -from / perPixel;
	const end = (duration - from) / perPixel;
	ctx.fillStyle = theme.outside;
	if (start > 0) {
		ctx.fillRect(0, 0, Math.min(w, start), h);
	}
	if (end < w) {
		ctx.fillRect(Math.max(0, end), 0, w - Math.max(0, end), h);
	}
}

/** A faint line down the picture for each beat, so a beat can be followed into the waveform. */
function drawBeatLines(
	ctx: CanvasRenderingContext2D,
	view: View,
	theme: WaveformTheme,
	beats: readonly Beat[],
) {
	const width = Math.max(1, Math.round(view.scale));
	for (const beat of beats) {
		ctx.fillStyle = beat.downbeat ? theme.downbeatLine : theme.beatLine;
		ctx.fillRect((beat.time - view.from) / view.perPixel - width / 2, 0, width, view.h);
	}
}

/** Beat ticks along the top and bottom edges, downbeats longer and darker with their bar number. */
function drawBeatTicks(
	ctx: CanvasRenderingContext2D,
	view: View,
	theme: WaveformTheme,
	beats: readonly Beat[],
	/** Whether the bars are wide enough apart for their numbers. */
	numbered: boolean,
) {
	const { h, scale } = view;
	ctx.font = `500 ${Math.round(10 * scale)}px ui-sans-serif, system-ui, sans-serif`;
	ctx.textAlign = "left";
	ctx.textBaseline = "top";
	for (const beat of beats) {
		const width = Math.max(1, Math.round(scale * (beat.downbeat ? 2 : 1)));
		const x = (beat.time - view.from) / view.perPixel - width / 2;
		const tick = h * (beat.downbeat ? 0.11 : 0.06);
		ctx.fillStyle = beat.downbeat ? theme.downbeat : theme.beat;
		ctx.fillRect(x, 0, width, tick);
		ctx.fillRect(x, h - tick, width, tick);
		if (beat.downbeat && numbered) {
			ctx.fillStyle = theme.barNumber;
			ctx.fillText(String(beat.bar), x + width + 3 * scale, 3 * scale);
		}
	}
}

/** The playhead: a line down the middle in the accent, with an arrow at each end. */
function drawPlayhead(ctx: CanvasRenderingContext2D, { w, h, scale }: View, theme: WaveformTheme) {
	const x = Math.round(w / 2);
	const line = Math.max(2, Math.round(1.5 * scale));
	const arrow = 5 * scale;
	ctx.fillStyle = theme.accent;
	ctx.fillRect(x - line / 2, 0, line, h);
	ctx.beginPath();
	ctx.moveTo(x - arrow, 0);
	ctx.lineTo(x + arrow, 0);
	ctx.lineTo(x, arrow * 1.2);
	ctx.moveTo(x - arrow, h);
	ctx.lineTo(x + arrow, h);
	ctx.lineTo(x, h - arrow * 1.2);
	ctx.fill();
}

/** `window` seconds either side of `now`, centred, with the beat grid, cues and playhead. */
export function drawDetail(
	ctx: CanvasRenderingContext2D,
	size: { w: number; h: number; scale: number },
	theme: WaveformTheme,
	analysis: TrackAnalysis,
	now: number,
	window: number,
	cues: readonly Cue[] = [],
	loop: LoopRegion | null = null,
) {
	const view: View = { ...size, from: now - window, perPixel: (2 * window) / size.w };
	const beats = beatsBetween(analysis, view.from, now + window);
	drawOutside(ctx, view, theme, analysis.duration);
	if (loop) {
		const x = (loop.start - view.from) / view.perPixel;
		drawLoopBand(ctx, view, theme, x, (loop.end - loop.start) / view.perPixel, loop.active);
	}
	drawBeatLines(ctx, view, theme, beats);
	drawColumns(ctx, view, analysis, theme);
	const barWidth = analysis.gridBpm ? 240 / analysis.gridBpm / view.perPixel : 0;
	drawBeatTicks(ctx, view, theme, beats, barWidth > 34 * size.scale);
	drawCues(ctx, view, cues);
	drawPlayhead(ctx, view, theme);
}
