import { type RefObject, useEffect, useRef } from "react";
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
	/** Only a touch that lands this close to the screen's left edge, as for going back. */
	fromEdge?: number;
	/** The finger moved the drag: how far along which axis. */
	onMove?: (axis: Axis, offset: number) => void;
	/** The finger let go of a drag, or the system took the touch away. */
	onRelease: (verdict: SwipeVerdict, axis: Axis, offset: number) => void;
}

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
			const { fromEdge, ways, distance } = latest.current;
			if (!touch || (fromEdge !== undefined && touch.clientX > fromEdge)) {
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
	const axis: Axis = way === "left" || way === "right" ? "x" : "y";
	const to = translateAlong(axis, way === "left" || way === "up" ? "-100%" : "100%");
	return el.animate([{ translate: from }, { translate: to }], {
		...LEAVE_MOTION,
		fill: "forwards",
	});
}
