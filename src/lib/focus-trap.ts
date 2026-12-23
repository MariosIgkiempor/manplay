import { type RefObject, useLayoutEffect } from "react";

const TAKES_FOCUS = "a[href], button, input, select, textarea, summary, [tabindex]";

/** What Tab stops at in `card`, in order. */
function tabStops(card: HTMLElement): HTMLElement[] {
	return [...card.querySelectorAll<HTMLElement>(TAKES_FOCUS)].filter(
		(element) =>
			element.tabIndex >= 0 &&
			!element.matches(":disabled") &&
			element.closest("[inert]") === null &&
			element.getClientRects().length > 0,
	);
}

/**
 * Which of `count` stops Tab goes to from the one at `at` (-1: from none of them), round from the
 * last to the first; `back` with Shift held. Null when there is nowhere to stop.
 */
export function nextStop(count: number, at: number, back: boolean): number | null {
	if (count === 0) {
		return null;
	}
	if (at === -1) {
		return back ? count - 1 : 0;
	}
	return (at + (back ? -1 : 1) + count) % count;
}

/**
 * Moves the focus on Tab without letting it out of `card`. True for a Tab, which it always answers:
 * the macOS webview's own Tab passes buttons by.
 */
export function tabWithin(card: HTMLElement | null, e: KeyboardEvent): boolean {
	if (e.key !== "Tab" || card === null) {
		return false;
	}
	const stops = tabStops(card);
	const focused = document.activeElement;
	const at = focused instanceof HTMLElement ? stops.indexOf(focused) : -1;
	const next = nextStop(stops.length, at, e.shiftKey);
	if (next !== null) {
		stops[next]?.focus();
	}
	return true;
}

/** Brings the focus into `card` as it opens, unless something in it has already taken it. */
export function useFocusInside(card: RefObject<HTMLElement | null>) {
	useLayoutEffect(() => {
		const element = card.current;
		if (element && !element.contains(document.activeElement)) {
			element.focus({ preventScroll: true });
		}
	}, [card]);
}
