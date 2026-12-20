import { useEffect } from "react";
import { AXIS_SLOP } from "#/lib/touch-swipe.ts";
import { leaveField } from "#/lib/use-touch-swipe.ts";

/** Every search and filter field asks for the keyboard's search key; a field that edits does not. */
const SEARCH_INPUT = "input[enterkeyhint=search]";

/**
 * Puts the keyboard away as a finger starts to scroll with a search or filter field focused, as an
 * iPhone's lists do. A tap, a scroll by the app, a sideways drag and a drag in the field leave it.
 */
export function useDragEndsSearch() {
	useEffect(() => {
		let start: { x: number; y: number } | null = null;
		const onStart = (e: TouchEvent) => {
			const field = document.activeElement;
			const touch = e.touches.length === 1 ? e.touches[0] : undefined;
			const inField = field !== null && e.target instanceof Node && field.contains(e.target);
			start =
				touch && !inField && field?.matches(SEARCH_INPUT)
					? { x: touch.clientX, y: touch.clientY }
					: null;
		};
		const onMove = (e: TouchEvent) => {
			const touch = e.touches[0];
			if (!(start && touch)) {
				return;
			}
			const across = Math.abs(touch.clientX - start.x);
			const down = Math.abs(touch.clientY - start.y);
			if (Math.max(across, down) < AXIS_SLOP) {
				return;
			}
			start = null;
			if (down >= across) {
				leaveField();
			}
		};
		// Before anything drawn here hears of it, so nothing that claims the touch hides it.
		const options = { capture: true, passive: true } as const;
		document.addEventListener("touchstart", onStart, options);
		document.addEventListener("touchmove", onMove, options);
		return () => {
			document.removeEventListener("touchstart", onStart, options);
			document.removeEventListener("touchmove", onMove, options);
		};
	}, []);
}
