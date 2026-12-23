import { type ControlPosition, toControlPosition } from "#/lib/api.ts";

/**
 * How the page's knobs and faders turn a pointer or a key into a position, 0 to 1, the way the
 * controller's do.
 */

type Pixels = number;
/** Degrees clockwise from straight up. */
type Degrees = number;

/** A drag this far up turns a knob from one end to the other; ⇧ held makes it four times finer. */
export const KNOB_TRAVEL: Pixels = 160;
const FINE = 4;

/** Where a knob is after the pointer moved `upBy` pixels up (down when negative) from `start`. */
export function knobDragged(start: number, upBy: Pixels, fine: boolean): ControlPosition {
	return toControlPosition(start + upBy / (KNOB_TRAVEL * (fine ? FINE : 1)));
}

/** Scrolling this far turns a control from one end to the other; a wheel's notch is about 100. */
const WHEEL_TRAVEL: Pixels = 1500;

/** What a scroll says: WebKit adds whether it is "natural", its deltas the reverse of the hand's. */
export interface Scroll {
	deltaX: number;
	deltaY: number;
	webkitDirectionInvertedFromDevice?: boolean;
}

/** Where a control is after a scroll: the hand going up or right turns it up. */
export function wheelTurned(
	value: number,
	{ deltaX, deltaY, webkitDirectionInvertedFromDevice: natural = false }: Scroll,
	fine: boolean,
): ControlPosition {
	// ⇧ turns a wheel's scroll sideways on macOS, but it is still the wheel going up or down.
	const vertical = Math.abs(deltaY) >= Math.abs(deltaX) || fine;
	const down = vertical ? deltaY || deltaX : -deltaX;
	const up = natural ? down : -down;
	return toControlPosition(value + up / (WHEEL_TRAVEL * (fine ? FINE : 1)));
}

/** One arrow key's step, and Page Up or Down's. */
const SMALL_STEP = 0.02;
const LARGE_STEP = 0.1;

/** What a key does to a knob or fader at `value`; null for a key it does not take. */
export function keyedPosition(value: number, key: string, centre: number): ControlPosition | null {
	switch (key) {
		case "ArrowUp":
		case "ArrowRight":
			return toControlPosition(value + SMALL_STEP);
		case "ArrowDown":
		case "ArrowLeft":
			return toControlPosition(value - SMALL_STEP);
		case "PageUp":
			return toControlPosition(value + LARGE_STEP);
		case "PageDown":
			return toControlPosition(value - LARGE_STEP);
		case "Home":
			return toControlPosition(0);
		case "End":
			return toControlPosition(1);
		case "Enter":
			return toControlPosition(centre);
		default:
			return null;
	}
}

/** The sweep of a knob's pointer, as on the hardware: from seven to five o'clock. */
export const KNOB_SWEEP: Degrees = 270;

/** Where a knob's pointer points at `value`. */
export function knobAngle(value: number): Degrees {
	return (toControlPosition(value) - 0.5) * KNOB_SWEEP;
}

/** A fader's track: where it starts on the screen along its length, and how long it is. */
export interface FaderTrack {
	start: Pixels;
	length: Pixels;
}

/**
 * The position under the pointer at `at`, along a track: a vertical fader's top is 1, a
 * horizontal one's left is 0.
 */
export function faderPosition(track: FaderTrack, at: Pixels, vertical: boolean): ControlPosition {
	if (track.length <= 0) {
		return toControlPosition(0);
	}
	const along = (at - track.start) / track.length;
	return toControlPosition(vertical ? 1 - along : along);
}

/** A knob's or slider's value as a screen reader says it: a centred one as left and right of it. */
export function spokenPosition(value: number, centred: boolean): string {
	const percent = Math.round(value * 100);
	if (!centred) {
		return `${percent}%`;
	}
	const off = Math.round((value - 0.5) * 200);
	return off === 0 ? "centre" : `${off > 0 ? "+" : "−"}${Math.abs(off)}%`;
}
