/**
 * How everything dragged inside the app moves, whatever it is: it is picked up one way, held one
 * way, and ends one of two ways, taken in by what it was dropped on or back at a place of its own.
 * What is drawn on the ghost (a row, a card of songs) changes none of it.
 */

type Pixels = number;

export interface GhostPoint {
	x: Pixels;
	y: Pixels;
}

/** Where something is on screen; a `DOMRect` is one. */
export interface GhostBox {
	left: Pixels;
	top: Pixels;
	width: Pixels;
	height: Pixels;
}

export interface GhostSize {
	width: Pixels;
	height: Pixels;
}

/** How large the ghost is while it is held, of its own size. */
export const HELD_SCALE = 1.03;
/** How small it starts as it is picked up. */
const PICKED_UP_SCALE = 0.85;
/** How small it gets as its target takes it in. */
const TAKEN_IN_SCALE = 0.3;
/** How far through its way home it starts to fade: it is seen to arrive first. */
const HOME_FADE_FROM = 0.7;

/** Picked up: the ghost pops out to its held size. */
export const PICK_UP_FRAMES: Keyframe[] = [
	{ scale: String(PICKED_UP_SCALE), opacity: 0 },
	{ scale: String(HELD_SCALE), opacity: 1 },
];

/**
 * How a drag ends: `into` what it was dropped on, which takes it in, or `home` to a place of its
 * own (its row where that now is, or where it was picked up when it was dropped nowhere).
 */
export type GhostEnd = { kind: "into"; box: GhostBox } | { kind: "home"; box: GhostBox };

/** The end of a drag from how it was let go: on a target or not, and where that target sent it. */
export function ghostEnd(
	phase: { kind: "landing"; into: GhostBox; landing: "zone" | "origin" } | { kind: "returning" },
	origin: GhostBox,
): GhostEnd {
	if (phase.kind === "returning") {
		return { kind: "home", box: origin };
	}
	return { kind: phase.landing === "zone" ? "into" : "home", box: phase.into };
}

/** A let-go ghost's flight: where its top left goes, and how it changes on the way. */
export interface GhostFlight {
	to: GhostPoint;
	frames: Keyframe[];
}

/**
 * The flight of a ghost of `size` to `end`: its middle goes to the middle of where it ends, and
 * it shrinks away into a target or settles to its own size and fades at home.
 */
export function ghostFlight(end: GhostEnd, size: GhostSize): GhostFlight {
	const to = {
		x: end.box.left + end.box.width / 2 - size.width / 2,
		y: end.box.top + end.box.height / 2 - size.height / 2,
	};
	const held = { scale: String(HELD_SCALE), opacity: 1 };
	return end.kind === "into"
		? { to, frames: [held, { scale: String(TAKEN_IN_SCALE), opacity: 0 }] }
		: {
				to,
				frames: [
					held,
					{ scale: "1", opacity: 1, offset: HOME_FADE_FROM },
					{ scale: "1", opacity: 0 },
				],
			};
}
