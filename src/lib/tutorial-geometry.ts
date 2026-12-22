/**
 * Where the tutorial's spotlight and its card go: the hole around the lit control, and the card
 * beside it, kept inside the window.
 */

type Pixels = number;

export interface Box {
	x: Pixels;
	y: Pixels;
	width: Pixels;
	height: Pixels;
}

export interface Size {
	width: Pixels;
	height: Pixels;
}

/** Room left around a lit control, so the ring does not sit on its edge. */
export const HOLE_PADDING: Pixels = 6;
/** The gap between the hole and the card. */
const CARD_GAP: Pixels = 12;
/** The least room kept between the card and the window's edge. */
const EDGE: Pixels = 16;

export function holeAround(target: Box): Box {
	return {
		x: target.x - HOLE_PADDING,
		y: target.y - HOLE_PADDING,
		width: target.width + HOLE_PADDING * 2,
		height: target.height + HOLE_PADDING * 2,
	};
}

/** Whether `box` has a size and its middle is inside the window. */
export function onScreen(box: Box, viewport: Size): boolean {
	const middleX = box.x + box.width / 2;
	const middleY = box.y + box.height / 2;
	return (
		box.width > 0 &&
		box.height > 0 &&
		middleX >= 0 &&
		middleY >= 0 &&
		middleX <= viewport.width &&
		middleY <= viewport.height
	);
}

/** Which side of the hole (or of the area kept clear) the card sits on. */
export type CardSide = "below" | "above" | "right" | "left" | "middle";

export interface CardPlace {
	x: Pixels;
	y: Pixels;
	side: CardSide;
}

function overlapArea(a: Box, b: Box): Pixels {
	const across = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
	const down = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
	return across > 0 && down > 0 ? across * down : 0;
}

/** `left`, or the nearest place to it where a card is inside `room`. */
const clampX = (left: Pixels, card: Size, room: Box) =>
	Math.min(Math.max(left, room.x + EDGE), room.x + room.width - card.width - EDGE);

/**
 * The four places for a card around `anchor`, in the order they are liked: below, above, right,
 * left. Along the edge it sits on, it is centred on `along` and kept inside the window.
 */
function placesAround(anchor: Box, along: Box, card: Size, room: Box): CardPlace[] {
	const x = clampX(along.x + along.width / 2 - card.width / 2, card, room);
	const y = Math.min(
		Math.max(along.y + along.height / 2 - card.height / 2, room.y + EDGE),
		room.y + room.height - card.height - EDGE,
	);
	return [
		{ x, y: anchor.y + anchor.height + CARD_GAP, side: "below" },
		{ x, y: anchor.y - CARD_GAP - card.height, side: "above" },
		{ x: anchor.x + anchor.width + CARD_GAP, y, side: "right" },
		{ x: anchor.x - CARD_GAP - card.width, y, side: "left" },
	];
}

/**
 * The card's top-left corner. Beside the hole when it fits, below it first, then above, right,
 * left, centred on it and kept inside `room`, the part of the window it may use. With `keepClear` (the dialog, menu or deck the
 * lit control is in, which has more the user must read or press), places around that area come
 * after, and the card goes where it covers the least of it, the likeliest place on a tie. With no
 * hole, in the middle of the room's lower part.
 */
export function placeCard(
	hole: Box | null,
	card: Size,
	room: Box,
	keepClear: Box | null = null,
): CardPlace {
	if (hole === null) {
		return {
			x: clampX(room.x + (room.width - card.width) / 2, card, room),
			y: room.y + room.height * 0.66 - card.height / 2,
			side: "middle",
		};
	}
	const places = [
		...placesAround(hole, hole, card, room),
		...(keepClear === null ? [] : placesAround(keepClear, hole, card, room)),
	];
	const insideRoom = (place: CardPlace) =>
		place.x >= room.x + EDGE &&
		place.y >= room.y + EDGE &&
		place.x + card.width <= room.x + room.width - EDGE &&
		place.y + card.height <= room.y + room.height - EDGE;
	const covered = (place: CardPlace) =>
		keepClear === null ? 0 : overlapArea({ ...place, ...card }, keepClear);
	let best: CardPlace | null = null;
	for (const place of places.filter(insideRoom)) {
		if (best === null || covered(place) < covered(best)) {
			best = place;
		}
	}
	return (
		best ?? {
			x: clampX(hole.x + hole.width / 2 - card.width / 2, card, room),
			y: Math.max(room.y + EDGE, room.y + room.height - card.height - EDGE),
			side: "below",
		}
	);
}

/** Whether two boxes differ by at least half a pixel anywhere. */
export function moved(a: Box | null, b: Box | null): boolean {
	if (a === null || b === null) {
		return a !== b;
	}
	return (
		Math.abs(a.x - b.x) >= 0.5 ||
		Math.abs(a.y - b.y) >= 0.5 ||
		Math.abs(a.width - b.width) >= 0.5 ||
		Math.abs(a.height - b.height) >= 0.5
	);
}

/**
 * The transform that draws an element placed at `home` where `drawn` is instead, about its
 * middle: a travel starts from it and eases to none, so it ends wherever home has moved to.
 */
export function offsetFrom(drawn: Box, home: Box): string {
	const across = drawn.x + drawn.width / 2 - (home.x + home.width / 2);
	const down = drawn.y + drawn.height / 2 - (home.y + home.height / 2);
	return `translate(${across}px, ${down}px) scale(${drawn.width / home.width}, ${drawn.height / home.height})`;
}

/** How much bigger than its hole the ring starts as it springs in. */
const GROW_FROM = 1.3;

/** `box` grown about its middle, for the ring to spring in from. */
export function grownAround(box: Box): Box {
	return {
		x: box.x - (box.width * (GROW_FROM - 1)) / 2,
		y: box.y - (box.height * (GROW_FROM - 1)) / 2,
		width: box.width * GROW_FROM,
		height: box.height * GROW_FROM,
	};
}

export const placeAt = (box: Pick<Box, "x" | "y">) => `translate(${box.x}px, ${box.y}px)`;
