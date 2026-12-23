import { type RefObject, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { ScreenBox } from "#/lib/grow-card.ts";
import { LEAVE_MOTION, popMotion, reducedMotion } from "#/lib/motion.ts";

/** How far the pane travels as it slides, in pixels: enough to read as coming from the edge. */
const SLIDE_PX = 48;
/** How long a copy of a card waits for the pane it was pinned into before it fades where it is. */
const ARRIVAL_WAIT_MS = 400;
/** How far through the trip the copy has faded out and left the pane on its own. */
const HANDOVER = 0.6;

function boxOf(el: Element): ScreenBox {
	const { left, top, width, height } = el.getBoundingClientRect();
	return { left, top, width, height };
}

/**
 * Lifts a shutting pane out of the row where it stands, so the page beside it takes the room at
 * once and the pane leaves over the canvas. Returns how to put it back.
 */
function liftOut(el: HTMLElement): () => void {
	const { offsetTop, offsetLeft, offsetWidth, offsetHeight } = el;
	const before = el.getAttribute("style") ?? "";
	Object.assign(el.style, {
		position: "absolute",
		top: `${offsetTop}px`,
		left: `${offsetLeft}px`,
		width: `${offsetWidth}px`,
		height: `${offsetHeight}px`,
		// It has no card of its own, so it takes the canvas's colour to cover the page it leaves over.
		background: "var(--canvas)",
		zIndex: "20",
		pointerEvents: "none",
	});
	return () => el.setAttribute("style", before);
}

/** What a change of the pane runs, and how to stop it and leave the pane as it was laid out. */
interface PaneMotion {
	animations: Animation[];
	stop: () => void;
}

function paneMotion(animations: Animation[], putBack?: () => void): PaneMotion {
	const stop = () => {
		for (const animation of animations) {
			animation.cancel();
		}
		putBack?.();
	};
	return { animations, stop };
}

/**
 * Slides `el` in from the right, or out to the right; null with reduced motion. Only its position
 * and opacity move, never its width, so the page beside it lays out once rather than every frame.
 */
function slide(el: HTMLElement, opening: boolean): PaneMotion | null {
	if (reducedMotion()) {
		return null;
	}
	const open = { translate: "0 0", opacity: 1 };
	const shut = { translate: `${SLIDE_PX}px 0`, opacity: 0 };
	if (opening) {
		return paneMotion([el.animate([shut, open], popMotion())]);
	}
	// Not put back once it is out: in the row again for the frame before it goes, it would push the
	// page aside.
	const putBack = liftOut(el);
	return paneMotion([el.animate([open, shut], { ...LEAVE_MOTION, fill: "forwards" })], putBack);
}

/** A copy of a card being pinned, left where the card was until the pane takes it over. */
interface Arrival {
	copy: HTMLElement;
	from: ScreenBox;
	expire: number;
}

let arrival: Arrival | null = null;

function fadeAway(copy: HTMLElement) {
	const gone = () => copy.remove();
	copy.animate([{ opacity: 1 }, { opacity: 0 }], LEAVE_MOTION).finished.then(gone, gone);
}

function takeArrival(): Arrival | null {
	const taken = arrival;
	arrival = null;
	if (taken) {
		window.clearTimeout(taken.expire);
	}
	return taken;
}

/** Keeps a copy's scrolled content where the card had it, so the copy shows what the card did. */
function copyScroll(from: HTMLElement, to: HTMLElement) {
	const scrolled = from.querySelectorAll("*");
	const copied = to.querySelectorAll("*");
	scrolled.forEach((el, i) => {
		const copy = copied[i];
		if (el.scrollTop > 0 && copy) {
			copy.scrollTop = el.scrollTop;
		}
	});
}

/**
 * Pins a card into the side pane: a copy of `frame` (the card as drawn) is left where the card
 * is, and as the pane opens it travels from there into the pane, so the card reads as moving
 * beside the page instead of vanishing while the pane slides in from the window's edge. Call it
 * just before the card gives way to the pane; with reduced motion it does nothing.
 */
export function pinIntoPane(frame: Element) {
	takeArrival()?.copy.remove();
	if (reducedMotion() || !(frame instanceof HTMLElement)) {
		return;
	}
	const from = boxOf(frame);
	const copy = frame.cloneNode(true);
	if (!(copy instanceof HTMLElement)) {
		return;
	}
	copy.setAttribute("aria-hidden", "true");
	copy.inert = true;
	Object.assign(copy.style, {
		position: "fixed",
		left: `${from.left}px`,
		top: `${from.top}px`,
		width: `${from.width}px`,
		height: `${from.height}px`,
		margin: "0",
		zIndex: "50",
		pointerEvents: "none",
		transformOrigin: "0 0",
	});
	document.body.append(copy);
	copyScroll(frame, copy);
	const expire = window.setTimeout(() => {
		if (arrival?.copy === copy) {
			arrival = null;
			fadeAway(copy);
		}
	}, ARRIVAL_WAIT_MS);
	arrival = { copy, from, expire };
}

/** What `from` is drawn as, laid over `to`, from `to`'s top left corner. */
function drawnOver(from: ScreenBox, to: ScreenBox): string {
	return `translate(${from.left - to.left}px, ${from.top - to.top}px) scale(${from.width / to.width})`;
}

/**
 * Carries a pinned card's copy into the pane. Both move on one spring over the same box, so they
 * read as one card: the copy fades as it goes and leaves the pane, which comes in under it.
 * `opening` also brings the pane itself in from the card's place; an open pane only takes the copy.
 */
function arrive(el: HTMLElement, { copy, from }: Arrival, opening: boolean): Animation[] {
	const to = boxOf(el);
	const travel = { ...popMotion(), fill: "both" as const };
	const handover = { ...LEAVE_MOTION, duration: travel.duration * HANDOVER, fill: "both" as const };
	const copyMoves = [
		copy.animate([{ transform: "none" }, { transform: drawnOver(to, from) }], travel),
		copy.animate([{ opacity: 1 }, { opacity: 0 }], handover),
	];
	const gone = () => copy.remove();
	copyMoves[1]?.finished.then(gone, gone);
	if (!opening) {
		return copyMoves;
	}
	return [
		...copyMoves,
		el.animate(
			[
				{ transformOrigin: "0 0", transform: drawnOver(from, to) },
				{ transformOrigin: "0 0", transform: "none" },
			],
			popMotion(),
		),
		el.animate([{ opacity: 0 }, { opacity: 1 }], { ...LEAVE_MOTION, duration: handover.duration }),
	];
}

type PaneChange = "opening" | "closing";

/** Whether the pane is opening, shutting, or neither (a new view in an open pane). */
function paneChange(wasOpen: boolean, isOpen: boolean): PaneChange | null {
	if (wasOpen === isOpen) {
		return null;
	}
	return isOpen ? "opening" : "closing";
}

/** Runs the change; `letGo` drops the shut pane's content, once it has slid shut. */
function move(el: HTMLElement | null, change: PaneChange, letGo: () => void): PaneMotion | null {
	const pinned = change === "opening" ? takeArrival() : null;
	if (el && pinned) {
		return paneMotion(arrive(el, pinned, true));
	}
	pinned?.copy.remove();
	const motion = el ? slide(el, change === "opening") : null;
	if (change === "closing") {
		const [leaving] = motion?.animations ?? [];
		if (leaving) {
			leaving.onfinish = letGo;
		} else {
			letGo();
		}
	}
	return motion;
}

/**
 * Opens and shuts a side pane by sliding it a short way in from the right edge and out again, or,
 * for a card pinned into it (`pinIntoPane`), by carrying the card over. The page beside it takes
 * its new width at once, in one layout, instead of reflowing every frame of a width animation.
 * While shutting the pane keeps showing what it showed (`shown`), then lets go. With reduced
 * motion it opens and shuts at once.
 */
export function usePanePresence<T>(value: T | null, pane: RefObject<HTMLElement | null>): T | null {
	const [shown, setShown] = useState<T | null>(value);
	// One that is open as its page opens arrives with the page.
	const wasOpen = useRef(value !== null);

	useEffect(() => {
		if (value !== null) {
			setShown(value);
		}
	}, [value]);

	const isOpen = value !== null;

	useLayoutEffect(() => {
		const change = paneChange(wasOpen.current, isOpen);
		wasOpen.current = isOpen;
		if (change === null) {
			return;
		}
		return move(pane.current, change, () => setShown(null))?.stop;
	}, [isOpen, pane]);

	// A card pinned while the pane is already open goes into it as the pane's view changes.
	useLayoutEffect(() => {
		const el = pane.current;
		if (value === null || el === null || arrival === null) {
			return;
		}
		const pinned = takeArrival();
		if (pinned) {
			arrive(el, pinned, false);
		}
	}, [value, pane]);

	return value ?? shown;
}
