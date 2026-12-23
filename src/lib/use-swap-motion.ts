import { useRef } from "react";

/**
 * The class that eases in a box keyed by `shown` (a tab's body, a card's view) each time it takes
 * the place of another. The first one arrives with whatever opened it, so it has no motion of its
 * own.
 */
export function useSwapMotion(shown: string | number): "fold-in" | undefined {
	const first = useRef<string | number | null>(shown);
	if (first.current !== null && first.current !== shown) {
		first.current = null;
	}
	return first.current === null ? "fold-in" : undefined;
}
