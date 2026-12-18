import { type RefObject, useLayoutEffect, useRef } from "react";
import { follow, slideOut, snapBack, useTouchSwipe } from "#/lib/use-touch-swipe.ts";

/** How close to the screen's left edge a finger lands to pull a page back. */
const EDGE = 24;
/** How far a page is pulled for letting go to go back. */
const PULL_BACK = 100;
/** Longest a page stays out of sight waiting for the one behind it before it comes back. */
const WAIT_MS = 1000;

/**
 * Back by pulling `ref`'s page right from the screen's left edge, as on an iPhone: the page
 * follows the finger, and let go far enough it slides away and `go` shows the one behind. It
 * comes back into place when `showing` (what the page is) changes. Returns the slide while the
 * page is away, for a sheet that closes instead of showing something else.
 */
export function useEdgeBack(
	ref: RefObject<HTMLElement | null>,
	{ enabled, go, showing }: { enabled: boolean; go: () => void; showing: string },
): RefObject<Animation | null> {
	const away = useRef<Animation | null>(null);
	useTouchSwipe(ref, {
		ways: ["right"],
		distance: PULL_BACK,
		fromEdge: EDGE,
		enabled,
		onMove: (axis, offset) => follow(ref.current, axis, offset),
		onRelease: (verdict) => {
			const el = ref.current;
			if (!el || verdict.result === "cancel") {
				snapBack(el);
				return;
			}
			const slide = slideOut(el, "right");
			if (!slide) {
				go();
				return;
			}
			away.current = slide;
			slide.finished
				.then(() => {
					go();
					// Going back may leave it showing the same thing; then it comes back anyway.
					setTimeout(() => {
						if (away.current === slide) {
							slide.cancel();
							away.current = null;
						}
					}, WAIT_MS);
				})
				.catch(() => undefined);
		},
	});
	// biome-ignore lint/correctness/useExhaustiveDependencies: back in place for what it shows now
	useLayoutEffect(() => {
		away.current?.cancel();
		away.current = null;
	}, [showing]);
	return away;
}
