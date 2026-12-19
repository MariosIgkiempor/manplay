import { type RefObject, useLayoutEffect, useRef } from "react";
import type { Way } from "#/lib/touch-swipe.ts";
import {
	follow,
	slideIn,
	slideOut,
	snapBack,
	type TouchSwipeOptions,
	useTouchSwipe,
} from "#/lib/use-touch-swipe.ts";

/** How far a song is pushed aside for letting go to change it. */
export const PUSH_SONG = 80;
/**
 * Longest something stays out of sight waiting for what comes next before it comes back, when
 * asking for it may end in nothing (a question answered no).
 */
const WAIT_MS = 1000;

const OPPOSITE: Record<Way, Way> = { left: "right", right: "left", up: "down", down: "up" };

export interface SwipeAwayOptions extends Omit<TouchSwipeOptions, "onMove" | "onRelease"> {
	/** Asks for what comes after pushing it away towards `way`. */
	go: (way: Way) => void;
	/** What it shows: once this changes it is back in place. */
	showing: string;
	/** Comes back in from the other side, as something new, rather than at once. */
	enter?: boolean;
	/**
	 * How long it waits out of sight for `showing` to change before it comes back as it was. Long
	 * where what comes next always comes but may take a while, as a song the player loads.
	 */
	waitMs?: number;
}

/**
 * Pushes `moved` out of sight with a finger on `area` for something else: the page behind it, the
 * next song. It follows the finger, and let go far enough it slides away and `go` asks for what
 * comes next. It is back in place when `showing` changes, or after a while if that never comes
 * (a question was asked first, and answered no). Returns the slide while it is away.
 */
export function useSwipeAway(
	area: RefObject<HTMLElement | null>,
	moved: RefObject<HTMLElement | null>,
	{ go, showing, enter = false, waitMs = WAIT_MS, ...swipe }: SwipeAwayOptions,
): RefObject<Animation | null> {
	const away = useRef<Animation | null>(null);
	const wentTo = useRef<Way>("left");
	useTouchSwipe(area, {
		...swipe,
		onMove: (axis, offset) => follow(moved.current, axis, offset),
		onRelease: (verdict) => {
			const el = moved.current;
			if (!el || verdict.result === "cancel") {
				snapBack(el);
				return;
			}
			const slide = slideOut(el, verdict.way);
			if (!slide) {
				go(verdict.way);
				return;
			}
			away.current = slide;
			wentTo.current = verdict.way;
			slide.finished
				.then(() => {
					go(verdict.way);
					setTimeout(() => {
						if (away.current === slide) {
							slide.cancel();
							away.current = null;
						}
					}, waitMs);
				})
				.catch(() => undefined);
		},
	});
	// biome-ignore lint/correctness/useExhaustiveDependencies: back in place for what it shows now
	useLayoutEffect(() => {
		const slide = away.current;
		const el = moved.current;
		if (!slide) {
			return;
		}
		slide.cancel();
		away.current = null;
		if (enter && el) {
			slideIn(el, OPPOSITE[wentTo.current]);
		}
	}, [showing]);
	return away;
}
