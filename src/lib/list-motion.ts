import { useCallback } from "react";
import { type Holder, holderOf, holderScale, placeIn } from "#/lib/drawn-scale.ts";
import { EdgeGlides, LIST_EDGE_ATTRIBUTE } from "#/lib/list-edge-motion.ts";
import { LEAVE_MOTION, popMotion, reducedMotion } from "#/lib/motion.ts";

/**
 * Lists that move their items into their new places. When rows are added, removed or reordered,
 * each row still in the list slides from where it was drawn to where it now sits, a removed row
 * stays drawn as a fading copy while the others close its gap, and a new row fades and grows in.
 *
 * It watches the DOM rather than React: whatever changes the list (a query refetch, a child
 * component's own state, a group folding) is caught the same way, just before the browser paints.
 */

/** Pixels on screen. */
type Pixels = number;

/** How far something is shifted from where it is laid out. */
export interface Offset {
	x: Pixels;
	y: Pixels;
}

/** Where an item is laid out in its list, ignoring the list's own slides: from the list's top left. */
export interface Placement {
	left: Pixels;
	top: Pixels;
	width: Pixels;
	height: Pixels;
}

/** A visible stretch of the list, in the same coordinates as `Placement`. */
export interface View {
	top: Pixels;
	bottom: Pixels;
}

/** What happened to a list's items between two layouts. */
export interface ListChange<Item> {
	/** Items in both layouts that moved, and by how much (old place minus new place). */
	moved: { item: Item; by: Offset }[];
	entered: Item[];
	left: Item[];
}

/** How a list shows its changes. */
export interface ListMotionOptions {
	/**
	 * Only slide the items that stay: a new item shows and a removed one goes at once. For results
	 * that follow typing, where a fading item would lag behind the keystroke.
	 */
	movesOnly?: boolean | undefined;
}

/** Moves smaller than this are rounding, not a change. */
const MIN_MOVE: Pixels = 0.5;
/** How small an arriving item starts, and a leaving one ends. */
const SHRUNK = 0.96;
/** A list just shown draws as it is, so a page opening or its first data arriving moves nothing. */
const SETTLE_MS = 400;

/** Marks an element whose children are items of the list around it too (a group, a subtree). */
export const LIST_GROUP_ATTRIBUTE = "data-list-group";
/** Spread on a group's element: `<div {...LIST_GROUP}>`. */
export const LIST_GROUP = { [LIST_GROUP_ATTRIBUTE]: "" } as const;
/**
 * Marks an item that goes as one with everything in it: a tag with its subtags. Acting on any row
 * inside it acts on all of it (`listItemOf`).
 */
export const LIST_WHOLE_ATTRIBUTE = "data-list-whole";
/** Spread on such an item: `<div {...LIST_GROUP} {...LIST_WHOLE}>`. */
export const LIST_WHOLE = { [LIST_WHOLE_ATTRIBUTE]: "" } as const;
/**
 * Marks the heading of a group that is pinned while the group scrolls by. It is where scrolling
 * puts it, not an item with a place of its own: it slides only with its group.
 */
export const LIST_PINNED_ATTRIBUTE = "data-list-pinned";
/** Spread on such a heading: `<div {...LIST_PINNED}>`. */
export const LIST_PINNED = { [LIST_PINNED_ATTRIBUTE]: "" } as const;
/** Sent (bubbling) from a list when its items start moving, for things that follow a row. */
export const LIST_MOTION_EVENT = "list-motion";

const ITEMS = `:scope > *, :scope [${LIST_GROUP_ATTRIBUTE}] > *, :scope [${LIST_EDGE_ATTRIBUTE}] > *`;
const GHOSTS_ATTRIBUTE = "data-list-ghosts";
/** On every moving list: a list inside another owns its own items and edges. */
export const LIST_ROOT_ATTRIBUTE = "data-list-motion";
/** On an item that left ahead of the list (`startLeaving`): no longer drawn, nor counted. */
const DEPARTED_ATTRIBUTE = "data-list-departed";
/**
 * An item that left ahead of the list and is still in it this long after was not removed after
 * all (the list was read again with it in): it comes back.
 */
const DEPARTED_GIVE_UP_MS = 3000;

/**
 * What an item grows from or shrinks about: the middle of the part of it on screen. About its own
 * middle, one far taller than the screen (a whole list) would slide by as it does.
 */
export function shrinksAbout(box: Placement, view: View): string {
	const top = Math.max(box.top, view.top);
	const bottom = Math.min(box.top + box.height, view.bottom);
	return `50% ${(top + bottom) / 2 - box.top}px`;
}

/** Which items entered, left or moved from `before` to `after`. */
export function diffPlacements<Item>(
	before: ReadonlyMap<Item, Placement>,
	after: ReadonlyMap<Item, Placement>,
): ListChange<Item> {
	const change: ListChange<Item> = { moved: [], entered: [], left: [] };
	for (const [item, now] of after) {
		const was = before.get(item);
		if (was === undefined) {
			change.entered.push(item);
			continue;
		}
		const by = { x: was.left - now.left, y: was.top - now.top };
		if (Math.abs(by.x) >= MIN_MOVE || Math.abs(by.y) >= MIN_MOVE) {
			change.moved.push({ item, by });
		}
	}
	for (const item of before.keys()) {
		if (!after.has(item)) {
			change.left.push(item);
		}
	}
	return change;
}

/** A computed `translate` ("none", "4px", "4px 8px", "4px 8px 0px") as an offset. */
export function parseTranslate(value: string): Offset {
	const [x = "0", y = "0"] = value === "none" ? [] : value.trim().split(/\s+/);
	const px = (part: string) => {
		const n = Number.parseFloat(part);
		return Number.isFinite(n) ? n : 0;
	};
	return { x: px(x), y: px(y) };
}

/** True when any of `box` is inside `view`. */
export function inView(box: Placement, view: View): boolean {
	return box.top + box.height > view.top && box.top < view.bottom;
}

/**
 * Where each item's slide starts, given how far its laid-out place moved (`by`, from
 * `diffPlacements`) and how far it is drawn away from that place right now (`drawn`, the sum of
 * its own and its groups' slides). Items sit inside each other (a tag inside its parent tag): an
 * item's slide carries its children along, so a child only slides by what is left over.
 * `items` is in document order, so a group comes before what it holds.
 */
export function slideStarts<Item>(
	items: readonly Item[],
	groupOf: (item: Item) => Item | null,
	by: ReadonlyMap<Item, Offset>,
	drawn: ReadonlyMap<Item, Offset>,
	slides: (item: Item, whole: Offset) => boolean = () => true,
): Map<Item, Offset> {
	const starts = new Map<Item, Offset>();
	const carried = new Map<Item, Offset>();
	const zero = { x: 0, y: 0 };
	for (const item of items) {
		const group = groupOf(item);
		const fromGroups = group === null ? zero : (carried.get(group) ?? zero);
		const moved = by.get(item) ?? zero;
		const shifted = drawn.get(item) ?? zero;
		const whole = { x: moved.x + shifted.x, y: moved.y + shifted.y };
		const start = { x: whole.x - fromGroups.x, y: whole.y - fromGroups.y };
		const still = Math.abs(start.x) < MIN_MOVE && Math.abs(start.y) < MIN_MOVE;
		if (!still && slides(item, whole)) {
			starts.set(item, start);
			carried.set(item, whole);
		} else {
			carried.set(item, fromGroups);
		}
	}
	return starts;
}

/** Every item sliding now, in any list, and its slide. */
const sliding = new WeakMap<Element, Animation>();

/** How far `element` alone is slid from its place right now. */
function ownSlide(element: Element): Offset {
	return sliding.has(element)
		? parseTranslate(getComputedStyle(element).translate)
		: { x: 0, y: 0 };
}

/**
 * `element`'s box where it is laid out, without the slides of the list items it is in: where it
 * is going, not where it is drawn mid-slide. For things that follow a row, like a highlight.
 */
export function laidOutRect(element: Element): DOMRect {
	const rect = element.getBoundingClientRect();
	let x = 0;
	let y = 0;
	for (let at: Element | null = element; at !== null; at = at.parentElement) {
		const slide = ownSlide(at);
		x += slide.x;
		y += slide.y;
	}
	return new DOMRect(rect.left - x, rect.top - y, rect.width, rect.height);
}

/** A list's items as laid out at one moment, and how far each is drawn from its place. */
interface Layout {
	/** In document order. */
	items: HTMLElement[];
	set: ReadonlySet<Element>;
	/** The list, as drawn as they were measured: their places hold while the page scrolls. */
	holder: Holder;
	drawn: Map<HTMLElement, Offset>;
	placements: Map<HTMLElement, Placement>;
}

/** Slides `item` from `start` away to its place, on the spring arrivals use. */
function startSlide(item: HTMLElement, start: Offset) {
	const slide = item.animate(
		[{ translate: `${start.x}px ${start.y}px` }, { translate: "0px 0px" }],
		popMotion(),
	);
	sliding.set(item, slide);
	slide.onfinish = () => {
		if (sliding.get(item) === slide) {
			sliding.delete(item);
		}
	};
}

/** False for `display: none`, which has no place: shown later, it arrives. */
const isDrawn = (item: Element) => item.getClientRects().length > 0;

/** `placements`, each moved by `by`. */
function shiftedBy<Item>(
	placements: ReadonlyMap<Item, Placement>,
	by: Offset,
): Map<Item, Placement> {
	const shifted = new Map<Item, Placement>();
	for (const [item, place] of placements) {
		shifted.set(item, { ...place, left: place.left + by.x, top: place.top + by.y });
	}
	return shifted;
}

/** `list` and every element around it that scrolls, nearest first. */
function scrollersOf(list: HTMLElement): HTMLElement[] {
	const scrollers: HTMLElement[] = [];
	for (let at: HTMLElement | null = list; at !== null; at = at.parentElement) {
		const { overflowX, overflowY } = getComputedStyle(at);
		if (
			/auto|scroll/.test(overflowY) ||
			/auto|scroll/.test(overflowX) ||
			at === document.scrollingElement
		) {
			scrollers.push(at);
		}
	}
	return scrollers;
}

/** Every list being watched now. */
const movingLists = new Set<MovingList>();

/** One list being watched: the last layout of its items, and the slides and copies it runs. */
class MovingList {
	private placements = new Map<HTMLElement, Placement>();
	private readonly shownAt = performance.now();
	private ghosts: HTMLElement | null = null;
	/** The cards in the list whose edges glide to their new heights (`LIST_EDGE`). */
	private readonly edges: EdgeGlides;
	private readonly mutations: MutationObserver;
	private readonly resizes: ResizeObserver;
	/** The items `resizes` watches. */
	private readonly watched = new WeakSet<Element>();
	/** When items last moved into new places. */
	private changedAt = Number.NEGATIVE_INFINITY;

	private readonly list: HTMLElement;
	private readonly movesOnly: boolean;
	/** The list and what it scrolls in: what can scroll it on screen without its items moving. */
	private readonly scrollers: HTMLElement[];
	/** How far `scrollers` were scrolled when `placements` were taken, or when they last scrolled. */
	private scrolled: Offset;
	private readonly onScroll = () => {
		this.scrolled = this.scrolledNow();
	};

	constructor(list: HTMLElement, options: ListMotionOptions) {
		this.list = list;
		list.setAttribute(LIST_ROOT_ATTRIBUTE, "");
		this.movesOnly = options.movesOnly ?? false;
		movingLists.add(this);
		if (getComputedStyle(list).position === "static") {
			// The copies of removed items are placed against the list.
			list.style.position = "relative";
		}
		this.scrollers = scrollersOf(list);
		this.scrolled = this.scrolledNow();
		this.mutations = new MutationObserver((records) => this.changed(records));
		this.mutations.observe(list, { childList: true, subtree: true });
		// A resize on its own (the window, a row's text wrapping) is not a change to show. Right
		// after one it is part of it: a row drawn for the first time (`content-visibility`) takes
		// its real height only once it is on screen, and the rows below follow on.
		this.resizes = new ResizeObserver(() => {
			this.update(performance.now() - this.changedAt < popMotion().duration);
		});
		this.resizes.observe(list);
		this.edges = new EdgeGlides(list);
		this.placements = this.measure().placements;
		window.addEventListener("scroll", this.onScroll, { capture: true, passive: true });
	}

	stop() {
		movingLists.delete(this);
		window.removeEventListener("scroll", this.onScroll, { capture: true });
		this.mutations.disconnect();
		this.resizes.disconnect();
		this.ghosts?.remove();
		this.edges.stop();
		this.list.removeAttribute(LIST_ROOT_ATTRIBUTE);
	}

	private items(): HTMLElement[] {
		return [...this.list.querySelectorAll(ITEMS)].filter(
			(item): item is HTMLElement =>
				item instanceof HTMLElement &&
				// The copies of removed items, and the rows inside a removed group's copy, are not.
				item.closest(`[${GHOSTS_ATTRIBUTE}], [${DEPARTED_ATTRIBUTE}]`) === null &&
				!item.hasAttribute(LIST_PINNED_ATTRIBUTE) &&
				!this.edges.owns(item) &&
				// A list inside this one (a card that moves its own rows) is an item; its rows are not.
				item.parentElement?.closest(`[${LIST_ROOT_ATTRIBUTE}]`) === this.list,
		);
	}

	/** True when `element` is in this list. */
	holds(element: Element): boolean {
		return this.list.contains(element);
	}

	/** True when this list sits inside `other`'s. */
	within(other: MovingList): boolean {
		return other.list !== this.list && other.list.contains(this.list);
	}

	/** The item of this list `element` is, or is in; the whole of a `LIST_WHOLE` item it is in. */
	itemOf(element: Element): HTMLElement | null {
		const items = new Set<Element>(this.items());
		const whole = element.closest(`[${LIST_WHOLE_ATTRIBUTE}]`);
		if (whole instanceof HTMLElement && items.has(whole)) {
			return whole;
		}
		for (let at: Element | null = element; at !== null && at !== this.list; at = at.parentElement) {
			if (at instanceof HTMLElement && items.has(at)) {
				return at;
			}
		}
		return null;
	}

	/**
	 * Takes `item` out of the list now, before whatever removes it does (a refetch): a fading copy
	 * stays where it was and the others close its gap. When it is then removed for real, nothing
	 * moves again. False when `item` is not one of this list's items.
	 */
	leaveNow(item: HTMLElement): boolean {
		const now = this.measure();
		const place = now.placements.get(item);
		if (place === undefined) {
			return false;
		}
		sliding.get(item)?.cancel();
		sliding.delete(item);
		if (!reducedMotion()) {
			this.leave(item, place, this.view(now.holder));
		}
		item.setAttribute(DEPARTED_ATTRIBUTE, "");
		item.style.display = "none";
		this.update(true);
		setTimeout(() => {
			if (item.isConnected && item.hasAttribute(DEPARTED_ATTRIBUTE)) {
				item.removeAttribute(DEPARTED_ATTRIBUTE);
				item.style.removeProperty("display");
				this.update(true);
			}
		}, DEPARTED_GIVE_UP_MS);
		return true;
	}

	private scrolledNow(): Offset {
		let x = 0;
		let y = 0;
		for (const scroller of this.scrollers) {
			x += scroller.scrollLeft;
			y += scroller.scrollTop;
		}
		return { x, y };
	}

	/** The part of the list on screen: in the window, and in the area it scrolls in. */
	private view(holder: Holder): View {
		const nearest = this.scrollers[0];
		const area = nearest === document.scrollingElement ? null : nearest;
		const box = area?.getBoundingClientRect();
		const top = Math.max(0, box?.top ?? 0);
		const bottom = Math.min(window.innerHeight, box?.bottom ?? window.innerHeight);
		const inList = (y: Pixels) => (y - holder.drawn.top) / holderScale(holder).y - holder.inset.y;
		return { top: inList(top), bottom: inList(bottom) };
	}

	/** The nearest item `item` sits inside, if any. */
	private groupOf(item: HTMLElement, items: ReadonlySet<Element>): HTMLElement | null {
		for (let at = item.parentElement; at !== null && at !== this.list; at = at.parentElement) {
			if (items.has(at)) {
				return at;
			}
		}
		return null;
	}

	/** Every item's laid-out place, and how far each is drawn from it now. */
	private measure(): Layout {
		const items = this.items();
		const holder = holderOf(this.list);
		const own = new Map<Element, Offset>();
		for (const item of items) {
			if (sliding.has(item)) {
				own.set(item, ownSlide(item));
			}
		}
		const set = new Set<Element>(items);
		for (const item of items) {
			if (!this.watched.has(item)) {
				this.watched.add(item);
				this.resizes.observe(item);
			}
		}
		const drawn = new Map<HTMLElement, Offset>();
		const placements = new Map<HTMLElement, Placement>();
		for (const item of items.filter(isDrawn)) {
			let x = 0;
			let y = 0;
			for (let at: HTMLElement | null = item; at !== null; at = this.groupOf(at, set)) {
				const slide = own.get(at);
				x += slide?.x ?? 0;
				y += slide?.y ?? 0;
			}
			drawn.set(item, { x, y });
			const size = { width: item.offsetWidth, height: item.offsetHeight };
			const at = placeIn(item.getBoundingClientRect(), size, holder);
			placements.set(item, { left: at.left - x, top: at.top - y, ...size });
		}
		return { items, set, holder, drawn, placements };
	}

	private changed(records: readonly MutationRecord[]) {
		const ghosts = this.ghosts;
		const own = (node: Node) =>
			(ghosts !== null && (node === ghosts || ghosts.contains(node))) || this.edges.owns(node);
		if (
			records.every(
				(r) => own(r.target) || [...r.addedNodes, ...r.removedNodes].every((node) => own(node)),
			)
		) {
			return;
		}
		this.update(true);
	}

	/** Takes the items' new places, and moves them there when `show` and motion is wanted. */
	private update(show: boolean) {
		// Removing rows can scroll what the list is in (the end can no longer be reached): rows
		// then start from where they were drawn before that scroll, too.
		const scrolled = this.scrolledNow();
		const before = shiftedBy(this.placements, {
			x: scrolled.x - this.scrolled.x,
			y: scrolled.y - this.scrolled.y,
		});
		this.scrolled = scrolled;
		const now = this.measure();
		this.placements = now.placements;
		const edgesBefore = this.edges.take();
		for (const item of before.keys()) {
			if (!now.set.has(item)) {
				this.resizes.unobserve(item);
				this.watched.delete(item);
			}
		}
		if (!show || performance.now() - this.shownAt < SETTLE_MS || reducedMotion()) {
			return;
		}
		this.changedAt = performance.now();
		this.animate(before, now, edgesBefore);
	}

	private animate(
		before: ReadonlyMap<HTMLElement, Placement>,
		now: Layout,
		edgesBefore: ReadonlyMap<HTMLElement, Pixels>,
	) {
		const change = diffPlacements(before, now.placements);
		const nothingMoved = change.moved.length + change.entered.length + change.left.length === 0;
		if (nothingMoved && !this.edges.changedFrom(edgesBefore)) {
			// Started again, what is still moving would lose its speed: a list in this one tidied up.
			return;
		}
		const view = this.view(now.holder);
		const slid = this.slide(change, now, view);
		if (slid.moving) {
			this.list.dispatchEvent(new CustomEvent(LIST_MOTION_EVENT, { bubbles: true }));
		}
		if (!this.movesOnly) {
			this.arrive([...change.entered, ...slid.cameIntoView], now, view);
			this.leaveAll(change.left, before, view);
		}
		// After the slides start, so an edge's slices start from where its card is drawn.
		this.edges.glide(edgesBefore, (edge) => this.slideInList(edge));
	}

	/** How far `element` is drawn from its place by its own and its groups' slides in this list. */
	private slideInList(element: HTMLElement): Offset {
		let x = 0;
		let y = 0;
		for (
			let at: HTMLElement | null = element;
			at !== null && at !== this.list;
			at = at.parentElement
		) {
			const slide = ownSlide(at);
			x += slide.x;
			y += slide.y;
		}
		return { x, y };
	}

	/**
	 * Slides every item on screen that moved from where it is drawn to its new place. One that
	 * comes from off screen arrives at its place instead of flying in from afar (it is returned),
	 * and one that goes off screen leaves a fading copy where it was.
	 */
	private slide(
		change: ListChange<HTMLElement>,
		now: Layout,
		view: View,
	): { moving: boolean; cameIntoView: HTMLElement[] } {
		const cameIntoView: HTMLElement[] = [];
		const movedBy = new Map(change.moved.map((moved) => [moved.item, moved.by]));
		// `whole` is how far the item is from where it was drawn, with what its groups carry.
		const onScreen = (item: HTMLElement, whole: Offset) => {
			const place = now.placements.get(item);
			if (place === undefined) {
				return false;
			}
			const was = { ...place, left: place.left + whole.x, top: place.top + whole.y };
			const toView = inView(place, view);
			if (toView && inView(was, view)) {
				return true;
			}
			if (toView) {
				cameIntoView.push(item);
			} else if (!this.movesOnly) {
				this.leave(item, was, view);
			}
			return false;
		};
		const groupOf = (item: HTMLElement) => this.groupOf(item, now.set);
		const starts = slideStarts(now.items, groupOf, movedBy, now.drawn, onScreen);
		let moving = false;
		for (const item of now.items) {
			// Mid-slide, the new slide starts from where the item is drawn (`drawn` counted it).
			sliding.get(item)?.cancel();
			sliding.delete(item);
			const start = starts.get(item);
			if (start !== undefined) {
				startSlide(item, start);
				moving = true;
			}
		}
		return { moving, cameIntoView };
	}

	/** Fades and grows in each new item on screen; one inside a new group comes in with it. */
	private arrive(entered: readonly HTMLElement[], now: Layout, view: View) {
		const arriving = new Set(entered);
		for (const item of entered) {
			const place = now.placements.get(item);
			const group = this.groupOf(item, now.set);
			if (place && inView(place, view) && !(group && arriving.has(group))) {
				const transformOrigin = shrinksAbout(place, view);
				item.animate(
					[
						{ opacity: 0, scale: SHRUNK, transformOrigin },
						{ opacity: 1, scale: 1, transformOrigin },
					],
					popMotion(),
				);
			}
		}
	}

	/** Leaves a fading copy of each removed item on screen; one inside a removed group goes with it. */
	private leaveAll(
		gone: readonly HTMLElement[],
		before: ReadonlyMap<HTMLElement, Placement>,
		view: View,
	) {
		// Still in the list but no longer an item (its group stopped being one): nothing to copy.
		const left = gone.filter((item) => !(item.isConnected && this.list.contains(item)));
		for (const item of left) {
			const place = before.get(item);
			const inLeaving = left.some((other) => other !== item && other.contains(item));
			if (place && !inLeaving) {
				this.leave(item, place, view);
			}
		}
	}

	/** Draws a copy of the removed `item` where it was, fading and shrinking away. */
	private leave(item: HTMLElement, place: Placement, view: View) {
		const copy = item.cloneNode(true);
		if (!(copy instanceof HTMLElement && place.height > 0 && inView(place, view))) {
			return;
		}
		for (const node of [copy, ...copy.querySelectorAll("[id]")]) {
			node.removeAttribute("id");
		}
		for (const part of [copy, ...copy.querySelectorAll<HTMLElement>("*")]) {
			// Put back in the page, its entrance animations would play again.
			part.style.animation = "none";
		}
		copy.removeAttribute("role");
		copy.removeAttribute("tabindex");
		Object.assign(copy.style, {
			position: "absolute",
			left: `${place.left}px`,
			top: `${place.top}px`,
			width: `${place.width}px`,
			height: `${place.height}px`,
			margin: "0",
			boxSizing: "border-box",
			transform: "none",
			transformOrigin: shrinksAbout(place, view),
			translate: "none",
		});
		this.ghostLayer().append(copy);
		const look = lookOf(item, copy);
		// A filter it had (the dim of a confirmed removal) stays as it is while it fades.
		const gone: Look = { opacity: 0, scale: SHRUNK, ...(look.filter && { filter: look.filter }) };
		const fading = copy.animate([{ ...look }, { ...gone }], {
			...LEAVE_MOTION,
			fill: "forwards",
		});
		fading.onfinish = () => {
			copy.remove();
			if (this.ghosts?.childElementCount === 0) {
				this.ghosts.remove();
				this.ghosts = null;
			}
		};
	}

	/** Where copies of removed items are drawn: under the list's rows, so the rows slide over them. */
	private ghostLayer(): HTMLElement {
		if (this.ghosts === null) {
			const layer = document.createElement("div");
			layer.setAttribute(GHOSTS_ATTRIBUTE, "");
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
			});
			// First, so `:last-child` rules (row gaps, hairlines) still land on the list's own rows.
			this.list.prepend(layer);
			this.ghosts = layer;
		}
		return this.ghosts;
	}
}

/** What a leaving copy fades from and to. */
interface Look {
	opacity: number | string;
	scale: number | string;
	filter?: string;
}

/**
 * How `item` looked when it was removed, drawn on `copy`: still mid-way through whatever it was
 * doing (arriving, or dimmed as its removal was confirmed), so the copy does not jump back to full.
 */
function lookOf(item: Element, copy: HTMLElement): Look {
	const replays = item.getAnimations().flatMap((running) => {
		const effect = running.effect;
		if (!(effect instanceof KeyframeEffect) || running.currentTime === null) {
			return [];
		}
		const replay = copy.animate(effect.getKeyframes(), effect.getTiming());
		replay.currentTime = running.currentTime;
		replay.pause();
		return [replay];
	});
	const style = getComputedStyle(copy);
	let look: Look = {
		opacity: style.opacity,
		scale: style.scale === "none" ? 1 : style.scale,
	};
	if (style.filter !== "none") {
		look = { ...look, filter: style.filter };
	}
	for (const replay of replays) {
		replay.cancel();
	}
	return look;
}

/** The innermost watched list `element` is in. */
function listOf(element: Element): MovingList | null {
	let found: MovingList | null = null;
	for (const list of movingLists) {
		if (list.holds(element) && (found === null || list.within(found))) {
			found = list;
		}
	}
	return found;
}

/**
 * The list item `element` is, or is in (the row a button inside it acts on), in the innermost
 * watched list holding it; null when it is in none.
 */
export function listItemOf(element: Element): HTMLElement | null {
	return listOf(element)?.itemOf(element) ?? null;
}

/**
 * Takes `item` (from `listItemOf`) out of its list now, the moment the action removing it is
 * done, instead of when the list is next read: it leaves as a removed item does, and the list
 * reading it gone later moves nothing again. False when it is in no watched list.
 */
export function startLeaving(item: HTMLElement): boolean {
	return listOf(item)?.leaveNow(item) ?? false;
}

/**
 * A ref that moves the items of the list it is put on into their new places whenever they change.
 * The list's items are its children, and the children of any element in it marked `LIST_GROUP`.
 */
export function useListMotion(
	options: ListMotionOptions = {},
): (list: HTMLElement | null) => (() => void) | undefined {
	const movesOnly = options.movesOnly ?? false;
	return useCallback(
		(list: HTMLElement | null) => {
			if (list === null) {
				return undefined;
			}
			const moving = new MovingList(list, { movesOnly });
			return () => moving.stop();
		},
		[movesOnly],
	);
}
