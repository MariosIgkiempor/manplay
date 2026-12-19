/**
 * One finger dragging something on a touch screen: a sheet pulled down, a page pulled back from
 * the left edge, a song pushed aside. The finger first has to show which axis it is going along;
 * if that is not one the thing can be dragged along, the touch is left to the page (it scrolls)
 * for the rest of its life. Once let go, the drag is done (`commit`) when it went far enough or
 * was flung, and undone (`cancel`) otherwise. No DOM here: `useTouchSwipe` feeds it touches.
 */

/** Which way a drag goes, as the finger moves on the screen. */
export type Way = "up" | "down" | "left" | "right";
export type Axis = "x" | "y";

type Pixels = number;
type Milliseconds = number;
/** Pixels per millisecond along the axis: positive towards the right or down. */
type Speed = number;

/** Where the finger is, in screen pixels, and when (an event's `timeStamp`). */
export interface TouchSample {
	x: Pixels;
	y: Pixels;
	at: Milliseconds;
}

/** One touch event, as the finger lands, moves, lifts, or is taken away by the system. */
export type TouchInput = TouchSample & { kind: "start" | "move" | "end" | "cancel" };

export type DragState =
	| { phase: "idle" }
	/** The finger is down and has not moved far enough to show its axis: it may still be a tap. */
	| { phase: "pending"; start: TouchSample }
	| { phase: "dragging"; axis: Axis; start: TouchSample; last: TouchSample; velocity: Speed }
	/** It went along another axis, or another way, first: the page scrolls, this does nothing. */
	| { phase: "ignored" };

export const IDLE_DRAG: DragState = { phase: "idle" };

/** What can be dragged, and how far is far enough. */
export interface SwipeSpec {
	ways: readonly Way[];
	/** How far the finger has to take it for letting go to do it. */
	distance: Pixels;
}

export type SwipeVerdict = { result: "commit"; way: Way } | { result: "cancel" };

export interface TouchStep {
	state: DragState;
	/** The axis being dragged along, once there is one. */
	axis: Axis | null;
	/** How far along the axis it is dragged; never past 0 towards a way it cannot go. */
	offset: Pixels;
	/** On letting go of a drag: whether it is done. Null for a tap and a touch left to the page. */
	verdict: SwipeVerdict | null;
}

/** How far the finger moves before its axis is known; less is still a tap. */
export const AXIS_SLOP: Pixels = 10;
/** A finger let go this fast towards a way does it, however short the drag. */
export const FLING_SPEED: Speed = 0.5;
/** A finger that rested this long before lifting was not flung. */
const STILL_MS: Milliseconds = 100;

const WAY_OF: Record<Axis, { less: Way; more: Way }> = {
	x: { less: "left", more: "right" },
	y: { less: "up", more: "down" },
};

const along = (axis: Axis, from: TouchSample, to: TouchSample): Pixels =>
	axis === "x" ? to.x - from.x : to.y - from.y;

const wayOf = (axis: Axis, distance: Pixels): Way =>
	distance < 0 ? WAY_OF[axis].less : WAY_OF[axis].more;

/** `distance` along `axis` with what lies towards a way the spec does not have cut to 0. */
function clamp(axis: Axis, distance: Pixels, spec: SwipeSpec): Pixels {
	return distance === 0 || spec.ways.includes(wayOf(axis, distance)) ? distance : 0;
}

const still = (state: DragState): TouchStep => ({ state, axis: null, offset: 0, verdict: null });

/** The verdict for a drag let go at `offset` with the finger moving at `velocity`. */
function verdict(axis: Axis, offset: Pixels, velocity: Speed, spec: SwipeSpec): SwipeVerdict {
	if (offset === 0) {
		return { result: "cancel" };
	}
	const flung = Math.abs(velocity) >= FLING_SPEED;
	const done = flung
		? Math.sign(velocity) === Math.sign(offset)
		: Math.abs(offset) >= spec.distance;
	return done ? { result: "commit", way: wayOf(axis, offset) } : { result: "cancel" };
}

type Pending = Extract<DragState, { phase: "pending" }>;
type Dragging = Extract<DragState, { phase: "dragging" }>;

/** A finger that is down but has no axis yet moves: it may now show one. */
function lock(state: Pending, sample: TouchSample, spec: SwipeSpec): TouchStep {
	const dx = sample.x - state.start.x;
	const dy = sample.y - state.start.y;
	if (Math.max(Math.abs(dx), Math.abs(dy)) < AXIS_SLOP) {
		return still(state);
	}
	const axis: Axis = Math.abs(dx) > Math.abs(dy) ? "x" : "y";
	if (!spec.ways.includes(wayOf(axis, axis === "x" ? dx : dy))) {
		return still({ phase: "ignored" });
	}
	return {
		state: { phase: "dragging", axis, start: state.start, last: sample, velocity: 0 },
		axis,
		offset: clamp(axis, along(axis, state.start, sample), spec),
		verdict: null,
	};
}

/** How fast the finger goes along the drag's axis as it reaches `sample`. */
function speedAt(state: Dragging, sample: TouchSample): Speed {
	const gap = sample.at - state.last.at;
	if (gap > STILL_MS) {
		return 0;
	}
	const moved = along(state.axis, state.last, sample);
	// A lift comes where the last move left the finger: it keeps that move's speed.
	return moved !== 0 && gap > 0 ? moved / gap : state.velocity;
}

/** A finger dragging moves, lifts, or is taken away. */
function carry(state: Dragging, input: TouchInput, spec: SwipeSpec): TouchStep {
	const sample: TouchSample = { x: input.x, y: input.y, at: input.at };
	const { axis } = state;
	const offset = clamp(axis, along(axis, state.start, sample), spec);
	if (input.kind === "cancel") {
		return { state: IDLE_DRAG, axis, offset, verdict: { result: "cancel" } };
	}
	const velocity = speedAt(state, sample);
	if (input.kind === "end") {
		return { state: IDLE_DRAG, axis, offset, verdict: verdict(axis, offset, velocity, spec) };
	}
	return { state: { ...state, last: sample, velocity }, axis, offset, verdict: null };
}

/** Takes one touch event into the drag. */
export function touchStep(state: DragState, input: TouchInput, spec: SwipeSpec): TouchStep {
	if (input.kind === "start") {
		return still({ phase: "pending", start: { x: input.x, y: input.y, at: input.at } });
	}
	switch (state.phase) {
		case "dragging":
			return carry(state, input, spec);
		case "pending":
			return input.kind === "move" ? lock(state, input, spec) : still(IDLE_DRAG);
		default:
			return still(input.kind === "move" ? state : IDLE_DRAG);
	}
}
