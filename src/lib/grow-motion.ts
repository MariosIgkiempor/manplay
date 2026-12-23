import { drawnAs, drawnThrough, type ScreenBox, sameBox } from "#/lib/grow-card.ts";
import { LEAVE_MOTION, popMotion } from "#/lib/motion.ts";

/** The content comes in a beat after the card starts to grow, and is gone before it shrinks. */
const CONTENT_DELAY_MS = 70;
const CONTENT_IN_MS = 180;
const CONTENT_OUT_MS = 90;
/** How far below its place the content starts as it rises in. */
const CONTENT_RISE_PX = 10;
/** How small the origin's picture starts as it lands back, before it springs to its size. */
const LANDING_SCALE = 0.94;
/** With nothing left to shrink into, a card shrinks this far towards its own middle and fades. */
const FADE_SCALE = 0.9;

export function boxOf(element: Element): ScreenBox {
	const { left, top, width, height } = element.getBoundingClientRect();
	return { left, top, width, height };
}

/** The parts of a card that move: its frame (`shell`) and its content (`body`). */
export interface CardParts {
	card: HTMLElement;
	shell: HTMLElement;
	body: HTMLElement;
}

/** What a card grows out of and shrinks back into. */
export interface CardOrigin {
	/** The picture that flies into the card (a cover), when the origin has one. */
	picture: Element | null;
	/** The thing pressed. */
	element: Element | null;
	/** Where the thing pressed was, for when it is no longer on the page. */
	box: ScreenBox;
}

/** The copy of the origin's picture on its way, and its place in the card. */
interface Flight {
	ghost: HTMLElement;
	/** Where it is laid out, as its motion was aimed. */
	at: ScreenBox;
	motion: Animation;
}

/** Where the frame is laid out: it fills what holds it, and is itself drawn elsewhere as it grows. */
const frameBox = (shell: HTMLElement): ScreenBox => boxOf(shell.parentElement ?? shell);

/** What is moving now, so a change of mind starts from where things are, not from the ends. */
export interface Running {
	opening: boolean;
	/** The frame's own box, as its motion was aimed. */
	at: ScreenBox;
	frame: Animation;
	/** The content rising into its place. */
	rise: Animation | null;
	flight: Flight | null;
	fades: Animation[];
	done: () => void;
}

const animationsOf = ({ frame, rise, flight, fades }: Running): Animation[] => [
	frame,
	...(rise ? [rise] : []),
	...(flight ? [flight.motion] : []),
	...fades,
];

/** Where the origin is now; once it has left the page, a spot inside the card to fade into. */
function originBox(origin: CardOrigin, card: ScreenBox, opening: boolean): ScreenBox {
	const live = origin.picture?.isConnected
		? origin.picture
		: origin.element?.isConnected
			? origin.element
			: null;
	if (live) {
		return boxOf(live);
	}
	if (opening) {
		return origin.box;
	}
	const inset = (1 - FADE_SCALE) / 2;
	return {
		left: card.left + card.width * inset,
		top: card.top + card.height * inset,
		width: card.width * FADE_SCALE,
		height: card.height * FADE_SCALE,
	};
}

/** Lays `ghost` out over `at`, inside `card`. */
function placeGhost(ghost: HTMLElement, at: ScreenBox, card: HTMLElement) {
	const corner = boxOf(card);
	Object.assign(ghost.style, {
		left: `${at.left - corner.left}px`,
		top: `${at.top - corner.top}px`,
		width: `${at.width}px`,
		height: `${at.height}px`,
	});
}

/** A copy of the origin's picture that flies between the origin and the card, above them both. */
function makeGhost(picture: Element, hero: HTMLElement, card: HTMLElement): HTMLElement {
	const ghost = document.createElement("div");
	placeGhost(ghost, boxOf(hero), card);
	ghost.setAttribute("aria-hidden", "true");
	ghost.append(picture.cloneNode(true));
	Object.assign(ghost.style, {
		position: "absolute",
		borderRadius: getComputedStyle(hero).borderRadius,
		overflow: "hidden",
		transformOrigin: "0 0",
		pointerEvents: "none",
		willChange: "transform",
	});
	card.append(ghost);
	return ghost;
}

/** Lets go of everything that is moving and shows the card's own picture again. */
export function stopMotion(running: Running | null, hero: HTMLElement | null) {
	for (const animation of running ? animationsOf(running) : []) {
		animation.cancel();
	}
	running?.flight?.ghost.remove();
	if (hero) {
		hero.style.visibility = "";
	}
}

/** True while any of `running` still moves. */
export const moves = (running: Running): boolean =>
	animationsOf(running).some((a) => a.playState === "running");

/** Where something laid out at `at` is drawn, moved by its animated `transform` or not. */
const drawnNow = (element: HTMLElement, at: ScreenBox): ScreenBox =>
	drawnThrough(at, getComputedStyle(element).transform);

/** Where the moving parts are now, read before they are let go; null when nothing is moving. */
interface Midway {
	frame: ScreenBox;
	ghost: ScreenBox | null;
	bodyOpacity: number;
	/** How far below its place the content is. */
	bodyDown: number;
}

const downNow = (body: HTMLElement): number =>
	Number.parseFloat(getComputedStyle(body).translate.split(" ")[1] ?? "0") || 0;

function readMidway(parts: CardParts, was: Running | null): Midway | null {
	if (!(was && moves(was))) {
		return null;
	}
	return {
		frame: boxOf(parts.shell),
		ghost: was.flight ? boxOf(was.flight.ghost) : null,
		bodyOpacity: Number(getComputedStyle(parts.body).opacity),
		bodyDown: downNow(parts.body),
	};
}

/**
 * Springs something laid out at `at` from where it is drawn (`from`) into its place. Whatever
 * grows out of a control grows with this, and takes it again when its place changes on the way.
 */
export function springInto(element: HTMLElement, at: ScreenBox, from: ScreenBox): Animation {
	return element.animate([{ transform: drawnAs(at, from) }, { transform: "none" }], {
		...popMotion(),
		fill: "both",
	});
}

/** Shrinks something laid out at `at` from where it is drawn (`from`) into `to`. */
function shrinkInto(element: HTMLElement, at: ScreenBox, from: ScreenBox, to: ScreenBox) {
	return element.animate([{ transform: drawnAs(at, from) }, { transform: drawnAs(at, to) }], {
		...LEAVE_MOTION,
		fill: "both",
	});
}

/** The frame takes over from the origin as it opens, and is gone as it lands back in it. */
function fadeFrame(shell: HTMLElement, opening: boolean, midway: Midway | null): Animation {
	return shell.animate(
		opening
			? [{ opacity: midway ? 1 : 0 }, { opacity: 1 }]
			: [{ opacity: 1 }, { opacity: 1, offset: 0.7 }, { opacity: 0 }],
		{ duration: opening ? 90 : LEAVE_MOTION.duration, easing: "linear", fill: "both" },
	);
}

function fadeBody(body: HTMLElement, opening: boolean, midway: Midway | null): Animation {
	// Shut while still on its way up, it fades where it is.
	const translate = `0 ${midway?.bodyDown ?? 0}px`;
	const stay = opening ? {} : { translate };
	return body.animate(
		[
			{ opacity: midway?.bodyOpacity ?? (opening ? 0 : 1), ...stay },
			{ opacity: opening ? 1 : 0, ...stay },
		],
		{
			duration: opening ? CONTENT_IN_MS : CONTENT_OUT_MS,
			delay: opening && !midway ? CONTENT_DELAY_MS : 0,
			easing: "ease-out",
			fill: "both",
		},
	);
}

/** The content rises into its place on the spring from `from` pixels below it. */
function raiseBody(body: HTMLElement, from: number, delay: number): Animation {
	return body.animate([{ translate: `0 ${from}px` }, { translate: "0 0" }], {
		...popMotion(),
		delay,
		fill: "both",
	});
}

/** Tidies up once everything has come to rest, unless something else takes over before. */
function settle(running: Running, hero: HTMLElement | null): Running {
	Promise.all(animationsOf(running).map((animation) => animation.finished)).then(
		() => {
			if (running.opening) {
				stopMotion(running, hero);
			}
			running.done();
		},
		() => undefined,
	);
	return running;
}

/**
 * Grows a card out of its origin, or shrinks it back in. The frame scales between the origin and
 * the card's own box; a copy of the origin's picture flies to `hero`, its place in the card; the
 * content fades. Only transforms and opacity move. Started mid-way, it carries on from where
 * everything is. `done` runs once it has all come to rest.
 */
export function growOrShrink(
	parts: CardParts,
	origin: CardOrigin,
	hero: HTMLElement | null,
	opening: boolean,
	was: Running | null,
	done: () => void,
): Running {
	const { card, shell, body } = parts;
	const midway = readMidway(parts, was);
	stopMotion(was, hero);

	const at = frameBox(shell);
	const out = originBox(origin, at, opening);
	// Measured before the content starts to move, so the copy lands exactly on the card's picture.
	const heroBox = hero ? boxOf(hero) : null;
	const picture = origin.picture?.isConnected ? origin.picture : null;
	const move = (element: HTMLElement, place: ScreenBox, now: ScreenBox | null) =>
		opening
			? springInto(element, place, now ?? out)
			: shrinkInto(element, place, now ?? place, out);
	let flight: Flight | null = null;
	if (hero && heroBox && picture) {
		const ghost = makeGhost(picture, hero, card);
		hero.style.visibility = "hidden";
		flight = { ghost, at: heroBox, motion: move(ghost, heroBox, midway?.ghost ?? null) };
	}
	return settle(
		{
			opening,
			at,
			frame: move(shell, at, midway?.frame ?? null),
			rise: opening ? raiseBody(body, CONTENT_RISE_PX, midway ? 0 : CONTENT_DELAY_MS) : null,
			flight,
			fades: [fadeFrame(shell, opening, midway), fadeBody(body, opening, midway)],
			done,
		},
		hero,
	);
}

/**
 * Aims a card still growing at where it now is: its content arrived on the way and made it taller,
 * or moved it. Everything goes on from where it was drawn before that, so nothing jumps.
 */
export function aimAgain(parts: CardParts, hero: HTMLElement | null, was: Running): Running {
	const { card, shell, body } = parts;
	const at = frameBox(shell);
	if (!(was.opening && moves(was)) || sameBox(at, was.at)) {
		return was;
	}
	const frameNow = drawnNow(shell, was.at);
	const riseNow = downNow(body);
	const ghostNow = was.flight ? drawnNow(was.flight.ghost, was.flight.at) : null;
	was.frame.cancel();
	was.rise?.cancel();
	was.flight?.motion.cancel();
	const heroBox = hero ? boxOf(hero) : null;
	let flight: Flight | null = null;
	if (was.flight && ghostNow && heroBox) {
		const { ghost } = was.flight;
		placeGhost(ghost, heroBox, card);
		flight = { ghost, at: heroBox, motion: springInto(ghost, heroBox, ghostNow) };
	} else {
		was.flight?.ghost.remove();
	}
	return settle(
		{
			...was,
			at,
			frame: springInto(shell, at, frameNow),
			rise: raiseBody(body, riseNow + was.at.top - at.top, 0),
			flight,
		},
		hero,
	);
}

/**
 * Springs a card at rest from the box it had (`from`) to its new one, its content with it when the
 * card had to move to show whole. Changed again on the way, `aimAgain` carries on from there.
 */
export function resize(parts: CardParts, from: ScreenBox): Running {
	const { shell, body } = parts;
	const at = frameBox(shell);
	return settle(
		{
			opening: true,
			at,
			frame: springInto(shell, at, from),
			rise: raiseBody(body, from.top - at.top, 0),
			flight: null,
			fades: [],
			done: () => undefined,
		},
		null,
	);
}

/** The origin's picture springs back to its size as it lands, so a close ends with a small bounce. */
export function land(picture: Element | null) {
	if (picture?.isConnected) {
		picture.animate([{ scale: LANDING_SCALE }, { scale: 1 }], popMotion());
	}
}
