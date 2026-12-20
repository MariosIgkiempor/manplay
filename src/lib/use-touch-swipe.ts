import { type RefObject, useEffect, useRef } from "react";
import { flushSync } from "react-dom";
import { LEAVE_MOTION, reducedMotion, TRAVEL_MOTION } from "#/lib/motion.ts";
import {
	type Axis,
	type DragState,
	IDLE_DRAG,
	type SwipeSpec,
	type SwipeVerdict,
	type TouchInput,
	touchStep,
	type Way,
} from "#/lib/touch-swipe.ts";

export interface TouchSwipeOptions extends SwipeSpec {
	/** Off, nothing is listened for. */
	enabled?: boolean;
	/**
	 * `only`: just a touch that lands within `EDGE` of the screen's left edge, which goes back.
	 * `never`: never such a touch, so it is left to going back.
	 */
	edge?: "only" | "never";
	/** The finger moved the drag: how far along which axis. */
	onMove?: (axis: Axis, offset: number) => void;
	/** The finger let go of a drag, or the system took the touch away. */
	onRelease: (verdict: SwipeVerdict, axis: Axis, offset: number) => void;
}

/** How close to the screen's left edge a finger lands to pull a page back. */
const EDGE = 24;

/** Whether a touch landing `x` pixels from the screen's left edge is one to drag, by `edge`. */
const takesAt = (edge: TouchSwipeOptions["edge"], x: number) =>
	edge === undefined || x <= EDGE === (edge === "only");

const EVERY_WAY: readonly Way[] = ["up", "down", "left", "right"];

const scrolls = (overflow: string) => overflow === "auto" || overflow === "scroll";

/**
 * The ways `el` keeps for itself: every way for what works with a finger itself (a waveform, a
 * slider), sideways for what scrolls sideways (a row of chips), and up or down for a list that can
 * still scroll that way, so a sheet is only pulled down from a list at its top.
 */
function claimedBy(el: Element): readonly Way[] {
	const style = getComputedStyle(el);
	if (
		el instanceof HTMLCanvasElement ||
		(el instanceof HTMLInputElement && el.type === "range") ||
		style.touchAction === "none"
	) {
		return EVERY_WAY;
	}
	const claimed: Way[] = [];
	if (scrolls(style.overflowX) && el.scrollWidth > el.clientWidth) {
		claimed.push("left", "right");
	}
	if (scrolls(style.overflowY) && el.scrollHeight > el.clientHeight) {
		if (el.scrollTop > 0) {
			claimed.push("down");
		}
		if (el.scrollTop + el.clientHeight < el.scrollHeight - 1) {
			claimed.push("up");
		}
	}
	return claimed;
}

/** The ways a touch landing on `target` in `root` can drag, of those asked for. */
function waysAt(target: EventTarget | null, root: HTMLElement, ways: readonly Way[]): Way[] {
	const claimed = new Set<Way>();
	for (
		let el = target instanceof Element ? target : null;
		el;
		el = el === root ? null : el.parentElement
	) {
		for (const way of claimedBy(el)) {
			claimed.add(way);
		}
	}
	return ways.filter((way) => !claimed.has(way));
}

/**
 * Takes the keyboard from the field being typed in, which saves on being left, and draws what that
 * changed. iOS does so for a tap elsewhere, but not for a swipe, nor as the app is left.
 */
export function leaveField() {
	const field = document.activeElement;
	if (field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement) {
		flushSync(() => field.blur());
	}
}

/**
 * Drags `ref`'s element with one finger, as `touchStep` reads it. Touch events rather than
 * pointer events: once the finger shows it is dragging this, its moves are claimed
 * (`preventDefault`) so the page under it stops scrolling, which pointer events cannot do. A tap
 * is left alone, so it still clicks.
 */
export function useTouchSwipe(ref: RefObject<HTMLElement | null>, options: TouchSwipeOptions) {
	const latest = useRef(options);
	latest.current = options;
	const enabled = options.enabled ?? true;
	useEffect(() => {
		const el = ref.current;
		if (!el || !enabled) {
			return;
		}
		let state: DragState = IDLE_DRAG;
		let spec: SwipeSpec = { ways: [], distance: 0 };
		let finger: number | null = null;
		const feed = (kind: TouchInput["kind"], touch: Touch, at: number) => {
			const step = touchStep(state, { kind, x: touch.clientX, y: touch.clientY, at }, spec);
			state = step.state;
			if (step.axis === null) {
				return false;
			}
			if (step.verdict) {
				if (step.verdict.result === "commit") {
					leaveField();
				}
				latest.current.onRelease(step.verdict, step.axis, step.offset);
			} else {
				latest.current.onMove?.(step.axis, step.offset);
			}
			return true;
		};
		const ours = (list: TouchList) =>
			[...list].find((touch) => touch.identifier === finger) ?? null;
		/** A second finger is a pinch or a scroll, not this: the drag is undone. */
		const abandon = (e: TouchEvent) => {
			const touch = ours(e.touches);
			if (touch && state.phase === "dragging") {
				feed("cancel", touch, e.timeStamp);
			}
			state = { phase: "ignored" };
		};
		const onStart = (e: TouchEvent) => {
			const touch = e.changedTouches[0];
			if (finger !== null || e.touches.length > 1) {
				abandon(e);
				return;
			}
			const { edge, ways, distance } = latest.current;
			if (!(touch && takesAt(edge, touch.clientX))) {
				return;
			}
			spec = { ways: waysAt(e.target, el, ways), distance };
			if (spec.ways.length === 0) {
				return;
			}
			finger = touch.identifier;
			feed("start", touch, e.timeStamp);
		};
		const onMove = (e: TouchEvent) => {
			const touch = ours(e.changedTouches);
			if (touch && feed("move", touch, e.timeStamp) && e.cancelable) {
				e.preventDefault();
			}
		};
		const onEnd = (e: TouchEvent) => {
			const touch = ours(e.changedTouches);
			if (touch) {
				feed(e.type === "touchcancel" ? "cancel" : "end", touch, e.timeStamp);
			}
			if (e.touches.length === 0) {
				finger = null;
				state = IDLE_DRAG;
			}
		};
		el.addEventListener("touchstart", onStart, { passive: true });
		el.addEventListener("touchmove", onMove, { passive: false });
		el.addEventListener("touchend", onEnd);
		el.addEventListener("touchcancel", onEnd);
		return () => {
			el.removeEventListener("touchstart", onStart);
			el.removeEventListener("touchmove", onMove);
			el.removeEventListener("touchend", onEnd);
			el.removeEventListener("touchcancel", onEnd);
		};
	}, [ref, enabled]);
}

/** A distance along `axis` (`12px`, `100%`) as a `translate` value. */
const translateAlong = (axis: Axis, distance: string) =>
	axis === "x" ? `${distance} 0` : `0 ${distance}`;

/** `distance` towards `way` as a `translate` value. */
const toward = (way: Way, distance: string) =>
	translateAlong(
		way === "left" || way === "right" ? "x" : "y",
		way === "left" || way === "up" ? `-${distance}` : distance,
	);

/** Holds `el` where the finger has dragged it. */
export function follow(el: HTMLElement | null, axis: Axis, offset: number) {
	if (el) {
		el.style.translate = translateAlong(axis, `${offset}px`);
	}
}

/**
 * Where `el` is now, for an animation to start from: where the finger left it, or where an
 * animation under way has taken it.
 */
export function draggedTo(el: HTMLElement): string {
	const { translate } = getComputedStyle(el);
	return translate === "none" ? "0 0" : translate;
}

/** Takes `el` back to its place from wherever it was dragged. */
export function snapBack(el: HTMLElement | null) {
	if (!el) {
		return;
	}
	const from = draggedTo(el);
	el.style.translate = "";
	if (!reducedMotion()) {
		el.animate([{ translate: from }, { translate: "0 0" }], TRAVEL_MOTION);
	}
}

/**
 * Carries `el` on from where it was dragged out of sight towards `way`, and leaves it there
 * until the animation is cancelled, which puts it back in its place. Null with reduced motion:
 * it goes back at once.
 */
export function slideOut(el: HTMLElement, way: Way): Animation | null {
	const from = draggedTo(el);
	el.style.translate = "";
	if (reducedMotion()) {
		return null;
	}
	return el.animate([{ translate: from }, { translate: toward(way, "100%") }], {
		...LEAVE_MOTION,
		fill: "forwards",
	});
}

/** Brings `el` into its place from halfway out towards `way`, fading in, as something new. */
export function slideIn(el: HTMLElement, way: Way) {
	if (!reducedMotion()) {
		el.animate(
			[
				{ translate: toward(way, "50%"), opacity: 0 },
				{ translate: "0 0", opacity: 1 },
			],
			TRAVEL_MOTION,
		);
	}
}
