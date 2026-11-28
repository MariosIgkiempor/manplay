import { type RefObject, useLayoutEffect } from "react";
import { currentActionOrigin } from "#/lib/action-anchor.ts";
import { drawnAs, type ScreenBox } from "#/lib/grow-card.ts";
import { boxOf } from "#/lib/grow-motion.ts";
import { LEAVE_MOTION, popMotion, reducedMotion } from "#/lib/motion.ts";

/** The frame takes over from the thing pressed this quickly, so it never shows as a blank box. */
const FRAME_IN_MS = 90;
/** The content comes in a beat after the frame starts to grow, as a `GrowCard`'s does. */
const CONTENT_DELAY_MS = 70;
const CONTENT_IN_MS = 180;
/** How far below its place the content starts as it rises in. */
const CONTENT_RISE = "0 10px";
/** The content leaves before the frame shrinks away, as a question's does going back into its button. */
const CONTENT_OUT_MS = 80;
/**
 * How far into the shrink the frame has faded away, so what reaches the control is the control
 * itself, never the card's empty frame.
 */
const FRAME_GONE_AT = 0.6;
/** How far a card with nothing left to go back into shrinks towards its middle as it fades. */
const FADE_SCALE = 0.96;

/** A card that grew out of a control, and how it was drawn as it closed. */
interface Grown {
	/** The control or row it grew out of; null when it grew from a bare point. */
	origin: Element | null;
	/** Where its frame was drawn on screen, while it was still growing; null once it had settled. */
	frame: ScreenBox | null;
	frameOpacity: number;
	contentOpacity: number;
	contentTranslate: string;
}

/** The cards on screen that grew out of something, so they can shrink back into it as they close. */
const grownCards = new WeakMap<HTMLElement, Grown>();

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
		let settled = false;
		const grown: Grown = {
			origin: origin.element,
			frame: null,
			frameOpacity: 1,
			contentOpacity: 1,
			contentTranslate: "0 0",
		};
		grownCards.set(element, grown);
		// Once at rest the card is drawn as it is, with nothing held over it.
		const settle = () => {
			settled = true;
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
		return () => {
			// Closed while still growing: the card leaves from where it is drawn now, not from rest.
			if (!settled) {
				const look = getComputedStyle(element);
				Object.assign(grown, {
					frame: boxOf(frame),
					frameOpacity: Number(getComputedStyle(frame).opacity),
					contentOpacity: Number(look.opacity),
					contentTranslate: look.translate === "none" ? "0 0" : look.translate,
				});
			}
			settle();
		};
	}, [card]);
}

/** Whether `element`, an origin still on the page, is somewhere a card could go back into. */
function onScreen(element: Element): ScreenBox | null {
	if (!element.isConnected) {
		return null;
	}
	const box = boxOf(element);
	const seen =
		box.width > 0 &&
		box.height > 0 &&
		box.left + box.width > 0 &&
		box.top + box.height > 0 &&
		box.left < window.innerWidth &&
		box.top < window.innerHeight;
	return seen ? box : null;
}

/**
 * Closes `copy`, the copy left on the page of a card (`card`) that grew out of a control: the
 * content fades first while the frame shrinks back into where the control is now, faded away
 * before it gets there, so what lands is the control itself. With the control gone the card
 * fades where it is. Either way it starts from how the card was drawn as it closed (mid-grow,
 * part faded). Returns null for a card that did not grow out of anything.
 */
export function shrinkBack(card: HTMLElement, copy: HTMLElement): Animation[] | null {
	const grown = grownCards.get(card);
	if (!grown) {
		return null;
	}
	const at = boxOf(copy);
	const content = { easing: "ease-out", fill: "both" } as const;
	const origin = grown.origin;
	const into = origin && onScreen(origin);
	if (!(origin && into)) {
		return [
			copy.animate(
				[
					{ opacity: grown.contentOpacity, translate: grown.contentTranslate, scale: 1 },
					{ opacity: 0, translate: grown.contentTranslate, scale: FADE_SCALE },
				],
				{ ...LEAVE_MOTION, fill: "both" },
			),
		];
	}
	const frame = makeFrame(copy, at);
	copy.before(frame);
	// The frame now carries the card's ground, edge and shadow; what is left of the card is content.
	Object.assign(copy.style, {
		backgroundColor: "transparent",
		borderColor: "transparent",
		boxShadow: "none",
	});
	const from = grown.frame ? drawnAs(at, grown.frame) : "none";
	const aimedAt = (to: ScreenBox): Keyframe[] => [
		{ transform: from },
		{ transform: drawnAs(at, to) },
	];
	const shrink = frame.animate(aimedAt(into), { ...LEAVE_MOTION, fill: "both" });
	followOrigin(shrink, origin, into, aimedAt);
	return [
		copy.animate(
			[
				{ opacity: grown.contentOpacity, translate: grown.contentTranslate },
				{ opacity: 0, translate: grown.contentTranslate },
			],
			{ ...content, duration: CONTENT_OUT_MS },
		),
		shrink,
		frame.animate([{ opacity: grown.frameOpacity }, { opacity: 0 }], {
			duration: LEAVE_MOTION.duration * FRAME_GONE_AT,
			easing: "ease-in",
			fill: "both",
		}),
	];
}

/**
 * Keeps `shrink` aimed at `origin` while it plays: the control can move as the card closes (its
 * row laid out again once the card has gone), and the frame should still land on it.
 */
function followOrigin(
	shrink: Animation,
	origin: Element,
	aimed: ScreenBox,
	keyframes: (to: ScreenBox) => Keyframe[],
) {
	let target = aimed;
	const follow = () => {
		if (shrink.playState === "finished" || shrink.playState === "idle") {
			return;
		}
		const now = onScreen(origin);
		if (now && !sameBox(now, target) && shrink.effect instanceof KeyframeEffect) {
			target = now;
			shrink.effect.setKeyframes(keyframes(now));
		}
		requestAnimationFrame(follow);
	};
	requestAnimationFrame(follow);
}
