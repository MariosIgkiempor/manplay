import { useRef } from "react";

/** What eases in: the box itself, or, for one that draws no box of its own, each thing in it. */
type SwapMotion = "fold-in" | "folds-in";

/**
 * The class that eases in a box keyed by `shown` (a tab's body, a card's view) each time it takes
 * the place of another. The first one arrives with whatever opened it, so it has no motion of its
 * own.
 */
export function useSwapMotion(
	shown: string | number,
	motion: SwapMotion = "fold-in",
): SwapMotion | undefined {
	const first = useRef<string | number | null>(shown);
	if (first.current !== null && first.current !== shown) {
		first.current = null;
	}
	return first.current === null ? motion : undefined;
}
