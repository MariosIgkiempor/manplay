import type { RefObject } from "react";
import { useSwipeAway } from "#/lib/use-swipe-away.ts";

/** How far a page is pulled for letting go to go back. */
const PULL_BACK = 100;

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
	return useSwipeAway(ref, ref, {
		ways: ["right"],
		distance: PULL_BACK,
		edge: "only",
		enabled,
		go,
		showing,
	});
}
