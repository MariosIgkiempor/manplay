/**
 * Where things are laid out, read from boxes on screen while what holds them is drawn at another
 * size: a popup growing out of its button starts at about a third of its own.
 */

/** Pixels on screen. */
type ScreenPixels = number;
/** Pixels as laid out, before anything around scales them. */
type LaidOutPixels = number;
/** How many screen pixels one laid-out pixel is drawn as. */
type Scale = number;

/** An element's box on screen. */
export interface DrawnBox {
	left: ScreenPixels;
	top: ScreenPixels;
	width: ScreenPixels;
	height: ScreenPixels;
}

/** An element's own size, whatever size it is drawn at. */
export interface LaidOutSize {
	width: LaidOutPixels;
	height: LaidOutPixels;
}

/** An element others are placed in: its box, its size, and where its content starts in it. */
export interface Holder {
	drawn: DrawnBox;
	size: LaidOutSize;
	/** From its corner to its content's: its border, less how far it is scrolled. */
	inset: { x: LaidOutPixels; y: LaidOutPixels };
}

/** Laid-out sizes are whole pixels and drawn ones are not: under this, nothing is scaled. */
const ROUNDING: ScreenPixels = 1;

/** The scale `drawn` pixels show a length of `laidOut` pixels at; 1 for one with no length. */
export function scaleOf(drawn: ScreenPixels, laidOut: LaidOutPixels): Scale {
	return laidOut <= 0 || drawn <= 0 || Math.abs(drawn - laidOut) < ROUNDING ? 1 : drawn / laidOut;
}

/** Reads `element` as something others are placed in. */
export function holderOf(element: HTMLElement): Holder {
	return {
		drawn: element.getBoundingClientRect(),
		size: { width: element.offsetWidth, height: element.offsetHeight },
		inset: {
			x: element.clientLeft - element.scrollLeft,
			y: element.clientTop - element.scrollTop,
		},
	};
}

/** The scale a holder is drawn at each way. */
export function holderScale({ drawn, size }: Holder): { x: Scale; y: Scale } {
	return { x: scaleOf(drawn.width, size.width), y: scaleOf(drawn.height, size.height) };
}

/**
 * Where the top left of something `size` big, drawn at `drawn`, is laid out in `holder`'s content.
 * Read from its centre, about which an arriving item grows.
 */
export function placeIn(
	drawn: DrawnBox,
	size: LaidOutSize,
	holder: Holder,
): { left: LaidOutPixels; top: LaidOutPixels } {
	const scale = holderScale(holder);
	const centreX = (drawn.left + drawn.width / 2 - holder.drawn.left) / scale.x;
	const centreY = (drawn.top + drawn.height / 2 - holder.drawn.top) / scale.y;
	return {
		left: centreX - holder.inset.x - size.width / 2,
		top: centreY - holder.inset.y - size.height / 2,
	};
}

/**
 * Where something drawn at `top` in `holder` comes to rest once the holder, growing about a point
 * `originY` down it, is at its own size.
 */
export function topAtRest(top: ScreenPixels, holder: Holder, originY: LaidOutPixels): ScreenPixels {
	const { y: scale } = holderScale(holder);
	const holderTop = holder.drawn.top - originY * (1 - scale);
	return holderTop + (top - holder.drawn.top) / scale;
}
