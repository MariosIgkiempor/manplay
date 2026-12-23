import { drawnAs, type ScreenBox } from "#/lib/grow-card.ts";
import { boxOf } from "#/lib/grow-motion.ts";
import { LEAVE_MOTION, morphMotion } from "#/lib/motion.ts";

/**
 * A button that turns into the card it opens: the card's frame (`shell`) starts drawn over the
 * button and springs out to its own size, the button fading as it does, and the content
 * (`body`) shows once there is room for it. Closing shrinks the frame back into the button.
 */
export interface MorphParts {
	card: HTMLElement;
	shell: HTMLElement;
	body: HTMLElement;
}

/** How a card is drawn at one moment, which its leaving starts from: part way in, it does not jump. */
export interface MorphLook {
	frame: ScreenBox;
	frameOpacity: number;
	bodyOpacity: number;
}

export function morphLook({ shell, body }: MorphParts): MorphLook {
	return {
		frame: boxOf(shell),
		frameOpacity: Number(getComputedStyle(shell).opacity),
		bodyOpacity: Number(getComputedStyle(body).opacity),
	};
}

/** The frame takes over from the button this quickly, so the two never both show. */
const SWAP_MS = 90;
/** The content comes in a beat after the frame starts to grow, and leaves before it shrinks. */
const BODY_DELAY_MS = 60;
const BODY_IN_MS = 160;
export const BODY_OUT_MS = 80;

/** Grows the frame out of `from`, the button pressed or the card this one replaces. */
export function morphOpen(parts: MorphParts, from: ScreenBox, fromCard: boolean): Animation[] {
	const at = boxOf(parts.card);
	const animations = [
		parts.shell.animate([{ transform: drawnAs(at, from) }, { transform: "none" }], {
			...morphMotion(),
			fill: "both",
		}),
		parts.body.animate([{ opacity: 0 }, { opacity: 1 }], {
			duration: BODY_IN_MS,
			delay: fromCard ? 0 : BODY_DELAY_MS,
			easing: "ease-out",
			fill: "both",
		}),
	];
	if (!fromCard) {
		animations.push(
			parts.shell.animate([{ opacity: 0 }, { opacity: 1 }], { duration: SWAP_MS, fill: "both" }),
		);
	}
	return animations;
}

/**
 * How far into the shrink the frame has faded away, so what lands in the button is the button
 * itself, never the card's empty frame.
 */
export const FRAME_GONE_AT = 0.6;
/** How far into the shrink the button, faded in underneath, takes the landing's wobble. */
const LANDING_AT = 0.7;
/** How small the button is as the frame gives way to it, before it springs to its size. */
const LANDING_SCALE = 0.8;

/**
 * Shrinks the frame back into `to` (the button) as it fades, the content gone first. The frame
 * does not bounce, since from a card's size any overshoot would flip it through nothing; the
 * button, fading in under it (`showOrigin`), takes up the wobble. Settles once the frame is gone.
 */
export function morphClose(parts: MorphParts, from: MorphLook, to: ScreenBox): Promise<Animation> {
	const at = boxOf(parts.card);
	parts.body.animate([{ opacity: from.bodyOpacity }, { opacity: 0 }], {
		duration: BODY_OUT_MS,
		easing: "ease-out",
		fill: "both",
	});
	parts.shell.animate([{ transform: drawnAs(at, from.frame) }, { transform: drawnAs(at, to) }], {
		...LEAVE_MOTION,
		fill: "both",
	});
	const fade = parts.shell.animate([{ opacity: from.frameOpacity }, { opacity: 0 }], {
		duration: LEAVE_MOTION.duration * FRAME_GONE_AT,
		easing: "ease-in",
		fill: "both",
	});
	return fade.finished;
}

/** The button turned into a card just now, and its fade, until the card lands back in it. */
let turned: { origin: HTMLElement; fade: Animation } | null = null;

/** The button that is a card now, which the next step of the same question grows out of too. */
export function turnedOrigin(): HTMLElement | null {
	return turned?.origin.isConnected ? turned.origin : null;
}

/** Fades the button out as its card takes its place. */
export function hideOrigin(origin: HTMLElement) {
	if (turned?.origin !== origin) {
		turned?.fade.cancel();
		const fade = origin.animate([{ opacity: 1 }, { opacity: 0 }], {
			duration: SWAP_MS,
			fill: "forwards",
		});
		turned = { origin, fade };
	}
}

/** Fades the card out where it is, for when the button it grew from is no longer on the page. */
export function morphFade(parts: MorphParts, from: MorphLook): Promise<Animation> {
	parts.body.animate([{ opacity: from.bodyOpacity }, { opacity: 0 }], {
		duration: BODY_OUT_MS,
		easing: "ease-out",
		fill: "both",
	});
	return parts.card.animate(
		[
			{ opacity: 1, scale: 1 },
			{ opacity: 0, scale: FADE_SCALE },
		],
		{ ...LEAVE_MOTION, fill: "both" },
	).finished;
}

/** How far a card with no button left to land in shrinks towards its middle as it fades. */
export const FADE_SCALE = 0.96;

/**
 * Fades the button back in under its shrinking card, small, and springs it to its size with a
 * wobble as the card lands in it.
 */
export function showOrigin(origin: HTMLElement) {
	const fade = turned?.origin === origin ? turned.fade : null;
	turned = null;
	if (!origin.isConnected) {
		fade?.cancel();
		return;
	}
	const landing = LEAVE_MOTION.duration * LANDING_AT;
	// To the button's own opacity: a button its confirm disabled is dimmed.
	origin.animate([{ opacity: 0 }, {}], {
		duration: landing,
		easing: "ease-out",
	});
	// The fade that hid the button gives way only once the one bringing it back is running.
	fade?.cancel();
	origin.animate([{ scale: LANDING_SCALE }, { scale: 1 }], {
		...morphMotion(),
		delay: landing,
		fill: "backwards",
	});
}

/**
 * A card that closed just now, for a card that opens in the same moment (the next step of the
 * same question) to grow out of, so the button stays turned into a card throughout.
 */
export interface Handoff {
	origin: HTMLElement;
	/** The card's overlay, which is off the page once the card has really gone. */
	overlay: HTMLElement;
	card: ScreenBox;
	at: number;
	/** Set once a card has grown out of it, so it no longer shrinks back into the button. */
	taken: boolean;
}

/** Only a card opened in the same moment takes over; any later one is a new question. */
const HANDOFF_MS = 100;

let handoff: Handoff | null = null;

export function leaveHandoff(left: Handoff) {
	handoff = left;
}

/** The card `origin` turned into that just closed, which the card opening now grows out of. */
export function takeHandoff(origin: HTMLElement, now: number): Handoff | null {
	const left = handoff;
	// Still on the page means React only re-ran its effects (StrictMode does that in development).
	if (left?.origin !== origin || left.overlay.isConnected || now - left.at > HANDOFF_MS) {
		return null;
	}
	left.taken = true;
	return left;
}
