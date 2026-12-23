import { holderOf, placeIn } from "#/lib/drawn-scale.ts";
import { popMotion } from "#/lib/motion.ts";

/**
 * The edges of a card around a moving list. When rows are added or removed, the card (its
 * ground, border and shadow) would snap to its new height in one frame while its rows slide.
 * Height cannot be animated, so for the glide the card's own surface is hidden and drawn
 * instead in three slices under its content: the top, with its rounded corners, stays; a middle
 * strip of plain ground and side borders stretches with `scale`; the bottom, with its corners,
 * slides with `translate`. The content itself is never scaled. On the same spring as the rows, the
 * bottom edge keeps pace with the last row.
 */

/** Pixels on screen. */
type Pixels = number;

/** Marks a group of a moving list whose own surface (ground, border, shadow) glides to its new height. */
export const LIST_EDGE_ATTRIBUTE = "data-list-edge";
/** Spread on a card's element: `<div {...LIST_EDGE}>`. Its children are items of the list too. */
export const LIST_EDGE = { [LIST_EDGE_ATTRIBUTE]: "" } as const;

const LAYER_ATTRIBUTE = "data-list-edges";
/** The same as `LIST_ROOT_ATTRIBUTE` in `list-motion.ts`, which imports this file. */
const LIST_ROOT_ATTRIBUTE = "data-list-motion";

/** How tall the rounded, untouchable ends of a surface are. */
export interface Caps {
	top: Pixels;
	bottom: Pixels;
}

/** Where the slices of a surface `to` tall sit, and how each starts so it is drawn `from` tall. */
export interface Slices {
	middleTop: Pixels;
	middleHeight: Pixels;
	/** The middle's starting `scale` on y, about its top. */
	middleScaleFrom: number;
	bottomTop: Pixels;
	/** The bottom's starting shift down (negative: up). */
	bottomShiftFrom: Pixels;
}

/** Changes smaller than this are rounding, not a change. */
const MIN_CHANGE: Pixels = 0.5;
/** How far round a slice its shadow may still show; only the side the slice is cut on is cut. */
const SHADOW_ROOM: Pixels = 64;

/** The first length of a computed radius ("16px", "16px 8px"), in pixels. */
export function parseRadius(value: string): Pixels {
	const n = Number.parseFloat(value);
	return Number.isFinite(n) ? n : 0;
}

/**
 * The slices that draw a surface `from` tall at the start and `to` tall at the end, or null when
 * either height leaves no room for a middle between the caps (the surface then just lands).
 */
export function slicesFor(from: Pixels, to: Pixels, caps: Caps): Slices | null {
	const ends = caps.top + caps.bottom;
	if (Math.abs(from - to) < MIN_CHANGE || from - ends < 1 || to - ends < 1) {
		return null;
	}
	const middleHeight = to - ends;
	return {
		middleTop: caps.top,
		middleHeight,
		middleScaleFrom: (from - ends) / middleHeight,
		bottomTop: caps.top + middleHeight,
		bottomShiftFrom: from - to,
	};
}

/** A surface's look, copied from its computed style, and what hides it on the element. */
interface Surface {
	look: Partial<CSSStyleDeclaration>;
	caps: Caps;
}

const SIDES = ["Top", "Right", "Bottom", "Left"] as const;
const CORNERS = ["TopLeft", "TopRight", "BottomRight", "BottomLeft"] as const;

function surfaceOf(element: HTMLElement): Surface {
	const style = getComputedStyle(element);
	const look: Record<string, string> = {
		backgroundColor: style.backgroundColor,
		backgroundImage: style.backgroundImage,
		boxShadow: style.boxShadow,
	};
	for (const side of SIDES) {
		for (const part of ["Width", "Style", "Color"] as const) {
			const key = `border${side}${part}` as const;
			look[key] = style[key];
		}
	}
	for (const corner of CORNERS) {
		const key = `border${corner}Radius` as const;
		look[key] = style[key];
	}
	const radius = (corner: (typeof CORNERS)[number]) => parseRadius(style[`border${corner}Radius`]);
	return {
		look,
		caps: {
			top: Math.ceil(
				Math.max(radius("TopLeft"), radius("TopRight"), parseRadius(style.borderTopWidth)),
			),
			bottom: Math.ceil(
				Math.max(radius("BottomLeft"), radius("BottomRight"), parseRadius(style.borderBottomWidth)),
			),
		},
	};
}

/** What the glide sets on the edge element itself, put back when it lands. */
const HIDING = ["background", "borderColor", "boxShadow", "overflow", "transition"] as const;

/** One edge gliding: its slices, and how to put the element back. */
interface Glide {
	surface: Surface;
	slices: HTMLElement;
	bottom: HTMLElement;
	animations: Animation[];
	saved: Record<(typeof HIDING)[number], string>;
}

function erase({ animations, slices }: Glide) {
	for (const animation of animations) {
		animation.cancel();
	}
	slices.remove();
}

/** How far `element`'s ancestors and it are drawn from where they are laid out, on y and x. */
type DrawnShift = { x: Pixels; y: Pixels };

/** The edges of one moving list, their last heights, and the glides it runs. */
export class EdgeGlides {
	private readonly list: HTMLElement;
	private layer: HTMLElement | null = null;
	private readonly gliding = new Map<HTMLElement, Glide>();
	private savedIsolation = "";
	private heights = new Map<HTMLElement, Pixels>();

	constructor(list: HTMLElement) {
		this.list = list;
		this.heights = this.measure();
	}

	/** True for the layer the slices are drawn in, and anything in it. */
	owns(node: Node): boolean {
		return this.layer !== null && (node === this.layer || this.layer.contains(node));
	}

	/** The list itself, when marked, and every edge in it. */
	private edges(): HTMLElement[] {
		const inside = [...this.list.querySelectorAll(`[${LIST_EDGE_ATTRIBUTE}]`)];
		const all = this.list.hasAttribute(LIST_EDGE_ATTRIBUTE) ? [this.list, ...inside] : inside;
		// An edge in (or of) a list inside this one glides with that list.
		return all.filter(
			(edge): edge is HTMLElement =>
				edge instanceof HTMLElement && edge.closest(`[${LIST_ROOT_ATTRIBUTE}]`) === this.list,
		);
	}

	private measure(): Map<HTMLElement, Pixels> {
		return new Map(this.edges().map((edge) => [edge, edge.offsetHeight]));
	}

	/** Takes the edges' new heights, keeping the last ones for `glide`. */
	take(): Map<HTMLElement, Pixels> {
		const before = this.heights;
		this.heights = this.measure();
		return before;
	}

	/** True when an edge came, went or changed height since `before`. */
	changedFrom(before: ReadonlyMap<HTMLElement, Pixels>): boolean {
		return (
			before.size !== this.heights.size ||
			[...this.heights].some(
				([edge, height]) => Math.abs((before.get(edge) ?? 0) - height) >= MIN_CHANGE,
			)
		);
	}

	/**
	 * Glides every edge whose height changed from `before` to now: from the height it is drawn
	 * at (mid-glide, where that glide has got to) to its new one. `shiftOf` says how far an edge
	 * is drawn from its laid-out place right now, so its slices start where it is drawn; its
	 * slides run on the same spring, so the slices slide with it to 0.
	 */
	glide(before: ReadonlyMap<HTMLElement, Pixels>, shiftOf: (edge: HTMLElement) => DrawnShift) {
		for (const [edge, to] of this.heights) {
			const was = before.get(edge);
			const running = this.gliding.get(edge);
			if (was === undefined || (running === undefined && Math.abs(was - to) < MIN_CHANGE)) {
				continue;
			}
			const from = was + (running ? shiftNow(running.bottom) : 0);
			this.start(edge, from, to, shiftOf(edge), running);
		}
		for (const [edge, running] of this.gliding) {
			if (!this.heights.has(edge)) {
				this.land(edge, running);
			}
		}
	}

	/** False when there is nothing to draw, or the slices would be cut off: a list that scrolls. */
	private canDrawFor(edge: HTMLElement): boolean {
		return edge.offsetWidth > 0 && !(edge === this.list && scrollsNow(edge));
	}

	private start(
		edge: HTMLElement,
		from: Pixels,
		to: Pixels,
		shift: DrawnShift,
		running: Glide | undefined,
	) {
		const surface = running?.surface ?? surfaceOf(edge);
		const slices = slicesFor(from, to, surface.caps);
		if (running) {
			erase(running);
			edge.style.overflow = running.saved.overflow;
		}
		if (slices === null || !this.canDrawFor(edge)) {
			if (running) {
				this.land(edge, running);
			}
			return;
		}
		// Read before the slices are drawn, which can make a scrollbar of their own.
		const overflow = cutsContent(edge) ? "visible" : edge.style.overflow;
		const { group, middle, bottom } = this.draw(edge, to, shift, surface, slices);
		const motion = popMotion();
		const animations = [
			middle.animate([{ scale: `1 ${slices.middleScaleFrom}` }, { scale: "1 1" }], motion),
			bottom.animate(
				[{ translate: `0px ${slices.bottomShiftFrom}px` }, { translate: "0px 0px" }],
				motion,
			),
		];
		if (Math.abs(shift.x) >= MIN_CHANGE || Math.abs(shift.y) >= MIN_CHANGE) {
			animations.push(
				group.animate(
					[{ translate: `${shift.x}px ${shift.y}px` }, { translate: "0px 0px" }],
					motion,
				),
			);
		}
		const glide: Glide = {
			surface,
			slices: group,
			bottom,
			animations,
			saved: running?.saved ?? this.hide(edge),
		};
		edge.style.overflow = overflow;
		this.gliding.set(edge, glide);
		const [first] = animations;
		if (first) {
			first.onfinish = () => {
				if (this.gliding.get(edge) === glide) {
					this.land(edge, glide);
				}
			};
		}
	}

	/** Draws the slices of `edge`, `to` tall, where it is laid out: as it is drawn less its `shift`. */
	private draw(
		edge: HTMLElement,
		to: Pixels,
		shift: DrawnShift,
		surface: Surface,
		slices: Slices,
	): { group: HTMLElement; middle: HTMLElement; bottom: HTMLElement } {
		const box = drawnBox(edge, this.list);
		const group = document.createElement("div");
		Object.assign(group.style, {
			position: "absolute",
			left: `${box.left - shift.x}px`,
			top: `${box.top - shift.y}px`,
			width: `${edge.offsetWidth}px`,
			height: `${to}px`,
		});
		const piece = (top: Pixels, height: Pixels, cut: Partial<CSSStyleDeclaration>) => {
			const element = document.createElement("div");
			Object.assign(element.style, surface.look, {
				position: "absolute",
				left: "0",
				right: "0",
				top: `${top}px`,
				height: `${height}px`,
				boxSizing: "border-box",
				...cut,
			});
			group.append(element);
			return element;
		};
		const room = `${SHADOW_ROOM}px`;
		piece(0, surface.caps.top, {
			borderBottomWidth: "0",
			borderBottomLeftRadius: "0",
			borderBottomRightRadius: "0",
			clipPath: `inset(-${room} -${room} 0 -${room})`,
		});
		const middle = piece(slices.middleTop, slices.middleHeight, {
			borderTopWidth: "0",
			borderBottomWidth: "0",
			borderRadius: "0",
			clipPath: `inset(0 -${room})`,
			transformOrigin: "top",
		});
		const bottom = piece(slices.bottomTop, surface.caps.bottom, {
			borderTopWidth: "0",
			borderTopLeftRadius: "0",
			borderTopRightRadius: "0",
			clipPath: `inset(0 -${room} -${room} -${room})`,
		});
		this.layerFor().append(group);
		return { group, middle, bottom };
	}

	/** Hides `edge`'s own surface, which the slices draw. */
	private hide(edge: HTMLElement): Glide["saved"] {
		const saved = Object.fromEntries(HIDING.map((key) => [key, edge.style[key]])) as Glide["saved"];
		Object.assign(edge.style, {
			transition: "none",
			background: "transparent",
			borderColor: "transparent",
			boxShadow: "none",
		});
		return saved;
	}

	/** Removes `edge`'s slices and gives it back its own surface, without a transition. */
	private land(edge: HTMLElement, glide: Glide) {
		erase(glide);
		this.gliding.delete(edge);
		const { transition, ...rest } = glide.saved;
		Object.assign(edge.style, rest);
		// The colours come back while transitions are still off, so they do not fade back in.
		getComputedStyle(edge).backgroundColor;
		edge.style.transition = transition;
		if (this.gliding.size === 0 && this.layer !== null) {
			this.layer.remove();
			this.layer = null;
			this.list.style.isolation = this.savedIsolation;
		}
	}

	/** Where slices are drawn: under everything in the list, above what is behind it. */
	private layerFor(): HTMLElement {
		if (this.layer === null) {
			const layer = document.createElement("div");
			layer.setAttribute(LAYER_ATTRIBUTE, "");
			layer.setAttribute("aria-hidden", "true");
			layer.inert = true;
			Object.assign(layer.style, {
				position: "absolute",
				left: "0",
				top: "0",
				width: "0",
				height: "0",
				overflow: "visible",
				pointerEvents: "none",
				zIndex: "-1",
			});
			// The list holds the layer's -1 so it stays above whatever is behind the list.
			this.savedIsolation = this.list.style.isolation;
			this.list.style.isolation = "isolate";
			this.list.prepend(layer);
			this.layer = layer;
		}
		return this.layer;
	}

	stop() {
		for (const [edge, glide] of this.gliding) {
			this.land(edge, glide);
		}
	}
}

/**
 * True when all that `scroller` holds shows without scrolling, by where it is laid out: rows
 * sliding in it, and the scrollbars those make, do not count.
 */
function holdsAll(scroller: HTMLElement): boolean {
	const last = scroller.lastElementChild;
	if (!(last instanceof HTMLElement)) {
		return true;
	}
	const start = last.offsetParent === scroller ? 0 : scroller.offsetTop + scroller.clientTop;
	const room = scroller.offsetHeight - scroller.clientTop * 2;
	return last.offsetTop + last.offsetHeight - start <= room + MIN_CHANGE;
}

/** True when `element` scrolls, and has something to scroll to. */
const scrollsNow = (element: HTMLElement) =>
	/auto|scroll/.test(getComputedStyle(element).overflowY) && !holdsAll(element);

/** True when `edge` cuts off rows sliding up from below its new bottom, and need not. */
function cutsContent(edge: HTMLElement): boolean {
	const { overflowX, overflowY } = getComputedStyle(edge);
	return /auto|scroll|hidden|clip/.test(overflowX + overflowY) && !scrollsNow(edge);
}

/** How far a slice is shifted on y right now. */
function shiftNow(element: HTMLElement): Pixels {
	const [, y = "0"] = getComputedStyle(element).translate.split(/\s+/);
	const n = Number.parseFloat(y);
	return Number.isFinite(n) ? n : 0;
}

/** `edge`'s border box as drawn now, from the top left of `list`'s padding box as it scrolls. */
function drawnBox(edge: HTMLElement, list: HTMLElement): { left: Pixels; top: Pixels } {
	const size = { width: edge.offsetWidth, height: edge.offsetHeight };
	return placeIn(edge.getBoundingClientRect(), size, holderOf(list));
}
