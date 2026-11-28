import { type RefObject, useLayoutEffect } from "react";
import { currentActionOrigin } from "#/lib/action-anchor.ts";
import { drawnAs, type ScreenBox } from "#/lib/grow-card.ts";
import { boxOf } from "#/lib/grow-motion.ts";
import { popMotion, reducedMotion } from "#/lib/motion.ts";

/** The frame takes over from the thing pressed this quickly, so it never shows as a blank box. */
const FRAME_IN_MS = 90;
/** The content comes in a beat after the frame starts to grow, as a `GrowCard`'s does. */
const CONTENT_DELAY_MS = 70;
const CONTENT_IN_MS = 180;
/** How far below its place the content starts as it rises in. */
const CONTENT_RISE = "0 10px";

/**
 * A stand-in for the card's frame, drawn as the card is (its ground, edge, corners and shadow)
 * and laid exactly over it. It grows out of the thing pressed while the card itself is still
 * hidden, so the card's content never stretches with it.
 */
function makeFrame(card: HTMLElement, at: ScreenBox): HTMLElement {
	const look = getComputedStyle(card);
	const frame = document.createElement("div");
	frame.setAttribute("aria-hidden", "true");
	placeFrame(frame, at);
	Object.assign(frame.style, {
		position: "fixed",
		margin: "0",
		boxSizing: "border-box",
		backgroundColor: look.backgroundColor,
		border: look.border,
		borderRadius: look.borderRadius,
		boxShadow: look.boxShadow,
		transformOrigin: "0 0",
		pointerEvents: "none",
		willChange: "transform, opacity",
	});
	return frame;
}

function placeFrame(frame: HTMLElement, at: ScreenBox) {
	Object.assign(frame.style, {
		left: `${at.left}px`,
		top: `${at.top}px`,
		width: `${at.width}px`,
		height: `${at.height}px`,
	});
}

/** Where the card is laid out, leaving out how far it still has to rise. */
function restingBox(card: HTMLElement): ScreenBox {
	const box = boxOf(card);
	const rise = Number.parseFloat(getComputedStyle(card).translate.split(" ")[1] ?? "0") || 0;
	return { ...box, top: box.top - rise };
}

/** Within a pixel: what a card laid out again without moving measures as. */
function sameBox(a: ScreenBox, b: ScreenBox): boolean {
	return (
		Math.abs(a.left - b.left) < 1 &&
		Math.abs(a.top - b.top) < 1 &&
		Math.abs(a.width - b.width) < 1 &&
		Math.abs(a.height - b.height) < 1
	);
}

/** The frame springs from wherever it is drawn now to `at`. */
function growFrame(frame: HTMLElement, at: ScreenBox, from: ScreenBox): Animation {
	return frame.animate([{ transform: drawnAs(at, from) }, { transform: "none" }], {
		...popMotion(),
		fill: "both",
	});
}

/**
 * Grows `card` out of the control or row the user just acted on, as it first shows: its frame
 * starts drawn over that control and springs out to the card's own size, and the content fades
 * and rises into it a beat later, the way a `GrowCard` and a button turning into its question
 * move. A card too big to sit on that control (a file picker, a review of many songs) still
 * visibly comes from it. With nothing acted on just now, the card shows as it otherwise would.
 */
export function useGrowFromAction(card: RefObject<HTMLElement | null>) {
	useLayoutEffect(() => {
		const element = card.current;
		const origin = currentActionOrigin();
		if (!(element && origin) || reducedMotion()) {
			return;
		}
		// The card's own entrance (a dialog frame's zoom) gives way, so one motion plays, not two.
		element.style.animation = "none";
		const at = boxOf(element);
		const frame = makeFrame(element, at);
		element.before(frame);
		// Until the stand-in leaves, its shadow is the card's: drawn twice it would darken, and
		// drop back as the stand-in went.
		const ownShadow = element.style.boxShadow;
		element.style.boxShadow = "none";
		const content = { delay: CONTENT_DELAY_MS, fill: "both" } as const;
		let grow = growFrame(frame, at, origin.box);
		const animations = [
			frame.animate([{ opacity: 0 }, { opacity: 1 }], { duration: FRAME_IN_MS, fill: "both" }),
			element.animate([{ opacity: 0 }, { opacity: 1 }], {
				...content,
				duration: CONTENT_IN_MS,
				easing: "ease-out",
			}),
			element.animate([{ translate: CONTENT_RISE }, { translate: "0 0" }], {
				...popMotion(),
				...content,
			}),
		];
		let placed = at;
		// Once at rest the card is drawn as it is, with nothing held over it.
		const settle = () => {
			follow.disconnect();
			grow.cancel();
			for (const animation of animations) {
				animation.cancel();
			}
			frame.remove();
			element.style.boxShadow = ownShadow;
		};
		const settleOnceStill = () => {
			if (![grow, ...animations].some((a) => a.playState === "running")) {
				settle();
			}
		};
		// A card whose content arrives as it grows (a list still loading) changes size: the frame
		// carries on from where it is to the card's new box, so the two still meet.
		const follow = new ResizeObserver(() => {
			const now = restingBox(element);
			if (sameBox(now, placed)) {
				return;
			}
			const drawn = boxOf(frame);
			grow.cancel();
			placeFrame(frame, now);
			placed = now;
			grow = growFrame(frame, now, drawn);
			void grow.finished.then(settleOnceStill, () => undefined);
		});
		for (const animation of [grow, ...animations]) {
			void animation.finished.then(settleOnceStill, () => undefined);
		}
		follow.observe(element);
		return settle;
	}, [card]);
}
