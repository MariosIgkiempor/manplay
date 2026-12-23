import {
	type ReactNode,
	type RefObject,
	useCallback,
	useEffect,
	useLayoutEffect,
	useRef,
	useState,
} from "react";
import { createPortal, flushSync } from "react-dom";
import { PANE_ATTRIBUTE } from "#/lib/active-pane.ts";
import {
	type CardPlace,
	GROW_CELL_ATTRIBUTE,
	GROW_FROM_ATTRIBUTE,
	GROW_HERO_ATTRIBUTE,
	GROW_LAYER_ATTRIBUTE,
	GROW_LIFTED_ATTRIBUTE,
	GROW_OPENER_ATTRIBUTE,
	PLAIN_REACH,
	placeInLayer,
	placeInWindow,
	type Reach,
	type ScreenBox,
	tallestIn,
	windowCentre,
} from "#/lib/grow-card.ts";
import {
	aimAgain,
	boxOf,
	type CardOrigin,
	type CardParts,
	growOrShrink,
	land,
	moves,
	type Running,
	resize,
	stopMotion,
} from "#/lib/grow-motion.ts";
import type { Pane } from "#/lib/key-routing.ts";
import { handFocusBack, useKeyScope } from "#/lib/keys.ts";
import { LIST_EDGE } from "#/lib/list-edge-motion.ts";
import { useListMotion } from "#/lib/list-motion.ts";
import { reducedMotion } from "#/lib/motion.ts";
import { FLOATING_FRAME, WELL } from "#/lib/page-layout.ts";
import { TOUR_KEEP_CLEAR } from "#/lib/tutorial-script.ts";
import { cn } from "#/lib/utils.ts";

/**
 * Keeps the press that closes a card from also pressing what it landed on (another tile, a tab),
 * as a press outside an open menu only closes the menu.
 */
function swallowClick() {
	const swallow = (e: MouseEvent) => {
		e.stopPropagation();
		e.preventDefault();
	};
	document.addEventListener("click", swallow, { capture: true, once: true });
	// The click, if one comes, follows the release at once.
	const release = () => setTimeout(() => document.removeEventListener("click", swallow, true), 0);
	document.addEventListener("pointerup", release, { capture: true, once: true });
}

/**
 * Escape closes the card, once whatever floats above it (a menu, a picker, a question) has closed
 * and unless typing in it. A press on the page outside the card closes it; a press in a menu or
 * the player does not.
 */
function useDismiss(card: RefObject<HTMLElement | null>, open: boolean, onClose: () => void) {
	const close = useRef(onClose);
	close.current = onClose;
	useKeyScope(
		open
			? {
					name: "detail card",
					layer: "overlay",
					onKey: (e) => {
						if (e.key !== "Escape") {
							return false;
						}
						close.current();
						return true;
					},
				}
			: null,
	);
	useEffect(() => {
		if (!open) {
			return;
		}
		const press = (e: PointerEvent) => {
			const target = e.target;
			if (!(target instanceof Element) || card.current?.contains(target)) {
				return;
			}
			// Menus, pickers and hints are drawn on the body, outside the page.
			if (target.closest("main")) {
				swallowClick();
				close.current();
			}
		};
		document.addEventListener("pointerdown", press);
		return () => document.removeEventListener("pointerdown", press);
	}, [card, open]);
}

/** The tallest the card may be, which its content scrolls within. */
const CARD_ROOM = "--card-room";

/** What a card found on the page when it opened: where it lives and what it grows out of. */
interface Source {
	/** The scrolling area it is laid out in; null when it floats over the window. */
	layer: HTMLElement | null;
	/** How far down that was scrolled as the card opened. */
	openedAt: number;
	/** The tile or row it belongs to, which shows its picture is out while the card is. */
	cell: Element | null;
	origin: CardOrigin;
}

function findSource(element: Element | null, box: ScreenBox | null): Source {
	const live = element?.isConnected ? element : null;
	const cell = live?.closest(`[${GROW_CELL_ATTRIBUTE}]`) ?? live;
	const inCell = cell?.querySelector(`[${GROW_FROM_ATTRIBUTE}]`) ?? null;
	// A link to something else in the cell (an album's artist) leaves the cell's picture where it is.
	const takes = live?.hasAttribute(GROW_OPENER_ATTRIBUTE) || (inCell && live?.contains(inCell));
	const picture = takes ? inCell : null;
	const layer = live?.closest<HTMLElement>(`[${GROW_LAYER_ATTRIBUTE}]`) ?? null;
	return {
		layer,
		openedAt: layer?.scrollTop ?? 0,
		cell: picture ? cell : null,
		origin: {
			picture,
			element: live,
			box: box ?? windowCentre({ width: window.innerWidth, height: window.innerHeight }),
		},
	};
}

/**
 * Where `el` is laid out inside `ancestor`, leaving out transforms and scrolling. The card is
 * placed again as it settles, while its content is still moving in; read from the boxes on
 * screen, that motion would move the card's place mid-grow.
 */
function layoutOffset(el: HTMLElement, ancestor: HTMLElement): Reach | null {
	let x = 0;
	let y = 0;
	let at: Element | null = el;
	while (at instanceof HTMLElement && at !== ancestor) {
		x += at.offsetLeft;
		y += at.offsetTop;
		at = at.offsetParent;
	}
	return at === ancestor ? { x, y } : null;
}

/** How far the card's picture is from the card's corner: the origin's picture grows in place. */
function pictureReach(source: Source, card: HTMLElement): Reach {
	const hero = source.origin.picture && card.querySelector(`[${GROW_HERO_ATTRIBUTE}]`);
	if (!(hero instanceof HTMLElement)) {
		return PLAIN_REACH;
	}
	return layoutOffset(hero, card) ?? PLAIN_REACH;
}

/** Holds the card to the height that shows, and says where it then goes. */
function place(source: Source, { card, body }: CardParts, width: number): CardPlace {
	const { origin, layer, openedAt } = source;
	const from = origin.picture?.isConnected
		? boxOf(origin.picture)
		: origin.element?.isConnected
			? boxOf(origin.element)
			: origin.box;
	card.style.setProperty(CARD_ROOM, `${tallestIn(layer?.clientHeight ?? window.innerHeight)}px`);
	const reach = pictureReach(source, card);
	const size = { width, height: body.offsetHeight };
	if (layer) {
		const scroll = { left: layer.scrollLeft, top: layer.scrollTop };
		return placeInLayer(from, { box: boxOf(layer), scroll, openedAt }, size, reach);
	}
	const inner = { width: window.innerWidth, height: window.innerHeight };
	return placeInWindow(from, inner, width, size.height, reach);
}

/** A card as it is laid out, and the size of what it is laid out in. */
interface LaidOut {
	top: number;
	height: number;
	room: string;
}

/** Glides an open card from where it was to where it now is; at rest, only when its content changed. */
function carryOn(parts: CardParts, running: Running, was: LaidOut, now: LaidOut): Running {
	if (moves(running)) {
		return aimAgain(parts, heroOf(parts), running);
	}
	// A window or a page of a new size it follows at once.
	if (now.height === was.height || now.room !== was.room) {
		return running;
	}
	const at = boxOf(parts.body);
	return resize(parts, { ...at, top: at.top + was.top - now.top, height: was.height });
}

const sizeOf = (el: Element) => `${el.clientWidth} ${el.clientHeight}`;

const samePlace = (a: CardPlace | null, b: CardPlace): boolean =>
	a?.left === b.left && a.top === b.top && a.width === b.width;

/**
 * Shut, the origin shows its picture again and takes back the focus the card had (or, gone from
 * the page, the list's cursor does).
 */
function handBack(card: HTMLElement, source: Source) {
	const hadFocus = card.contains(document.activeElement);
	source.cell?.removeAttribute(GROW_LIFTED_ATTRIBUTE);
	if (hadFocus) {
		handFocusBack(source.origin.element, { force: true });
	}
	land(source.origin.picture);
}

/**
 * A card that grows out of the thing that opened it (a tile, a row, a button) and lies over
 * whatever is around it, moving none of it. Grown from something on the page it is part of the
 * page and scrolls with it; grown from anywhere else (the player, the sidebar) it floats over the
 * window. A picture marked `GROW_FROM_ATTRIBUTE` in the origin flies to the one marked
 * `GROW_HERO_ATTRIBUTE` in the card. Escape or a press elsewhere on the page closes it; `onClosed`
 * runs once it has shrunk back, which is when to stop rendering it.
 */
export function GrowCard({
	open,
	originElement,
	originBox,
	onClose,
	onClosed,
	label,
	pane,
	width = 640,
	bar,
	footer,
	className,
	children,
}: {
	open: boolean;
	/** The thing pressed, which the card grows out of. */
	originElement: Element | null;
	/** Where that was, for when it has left the page; without either the card grows mid-window. */
	originBox: ScreenBox | null;
	onClose: () => void;
	onClosed: () => void;
	/** What the card holds, for a screen reader. */
	label: string;
	/** The pane it counts as while open (`active-pane.ts`); the page's when not given. */
	pane?: Pane;
	/** Its width in pixels where there is the room. */
	width?: number;
	/** A line of controls above the content, which stays while the content scrolls. */
	bar?: ReactNode;
	/** Under the well on the frame, which stays while the content scrolls (`FrameFooterSlot`). */
	footer?: ReactNode;
	/** Pads the scrolling content. */
	className?: string;
	children: ReactNode;
}) {
	const [source] = useState(() => findSource(originElement, originBox));
	const [placed, setPlaced] = useState<CardPlace | null>(null);
	const card = useRef<HTMLElement>(null);
	const shell = useRef<HTMLDivElement>(null);
	const body = useRef<HTMLDivElement>(null);
	const glideParts = useListMotion({ movesOnly: true });
	const bodyRef = useCallback(
		(el: HTMLDivElement | null) => {
			body.current = el;
			const stop = glideParts(el);
			return () => {
				stop?.();
				body.current = null;
			};
		},
		[glideParts],
	);
	const running = useRef<Running | null>(null);
	const wasOpen = useRef(false);
	const closed = useRef(onClosed);
	closed.current = onClosed;

	useDismiss(card, open, onClose);

	// Finds its place; again whenever the room it has, or its own height, changes.
	useLayoutEffect(() => {
		const parts = partsOf(card.current, shell.current, body.current);
		if (!parts) {
			return;
		}
		source.cell?.setAttribute(GROW_LIFTED_ATTRIBUTE, "");
		let now = place(source, parts, width);
		setPlaced(now);
		const layOut = (): LaidOut => ({
			top: now.top,
			height: parts.body.offsetHeight,
			room: sizeOf(source.layer ?? document.documentElement),
		});
		let laidOut = layOut();
		const move = () => {
			const next = place(source, parts, width);
			if (!samePlace(now, next)) {
				now = next;
				// Drawn before the next paint, so it is never seen at its new size in its old place.
				flushSync(() => setPlaced(next));
			}
			const was = laidOut;
			laidOut = layOut();
			if (running.current?.opening) {
				running.current = carryOn(parts, running.current, was, laidOut);
			}
		};
		let frame = 0;
		const watch = new ResizeObserver(() => {
			cancelAnimationFrame(frame);
			if (place(source, parts, width).width === now.width) {
				move();
			} else {
				// A new width can change its height, which this pass would have to answer again.
				frame = requestAnimationFrame(move);
			}
		});
		watch.observe(parts.card);
		if (source.layer) {
			watch.observe(source.layer);
		}
		window.addEventListener("resize", move);
		return () => {
			cancelAnimationFrame(frame);
			watch.disconnect();
			window.removeEventListener("resize", move);
			source.cell?.removeAttribute(GROW_LIFTED_ATTRIBUTE);
		};
	}, [source, width]);

	const isPlaced = placed !== null;
	useLayoutEffect(() => {
		const parts = partsOf(card.current, shell.current, body.current);
		if (!(isPlaced && parts) || wasOpen.current === open) {
			return;
		}
		wasOpen.current = open;
		const finish = () => {
			running.current = null;
			handBack(parts.card, source);
			closed.current();
		};
		running.current = change(parts, source, open, running.current, finish);
	}, [open, isPlaced, source]);

	// Leaving the page mid-way lets go of what was moving. Gone without shrinking back (pinned into
	// the side panel), it hands the focus it had back as well.
	useEffect(
		() => () => {
			stopMotion(running.current, null);
			handFocusBack(source.origin.element);
		},
		[source],
	);

	return createPortal(
		<section
			ref={card}
			aria-label={label}
			tabIndex={-1}
			data-grow-card
			{...(pane ? { [PANE_ATTRIBUTE]: pane } : {})}
			{...TOUR_KEEP_CLEAR}
			className={cn(
				// Above a page's sticky header (z-30), which a card grown from the first row reaches into.
				"z-40 outline-none",
				source.layer ? "absolute pb-8" : "fixed",
			)}
			style={
				placed
					? { left: placed.left, top: placed.top, width: placed.width }
					: { left: 0, top: 0, width, visibility: "hidden" }
			}
		>
			<div className="relative">
				<div
					ref={shell}
					aria-hidden="true"
					className={cn("absolute inset-0 origin-top-left will-change-transform", FLOATING_FRAME)}
				/>
				<div ref={bodyRef} className="relative flex max-h-(--card-room) flex-col p-1">
					{bar}
					<div {...LIST_EDGE} className={cn(WELL, "flex min-h-0 flex-col overflow-hidden")}>
						<div
							{...LIST_EDGE}
							className={cn(
								"max-h-[min(44rem,calc(100dvh-15rem))] min-h-0 overflow-y-auto overscroll-contain",
								className,
							)}
						>
							{children}
						</div>
					</div>
					{footer}
				</div>
			</div>
		</section>,
		source.layer ?? document.body,
	);
}

function partsOf(
	card: HTMLElement | null,
	shell: HTMLElement | null,
	body: HTMLElement | null,
): CardParts | null {
	return card && shell && body ? { card, shell, body } : null;
}

/** Where the origin's picture lands in the card. */
function heroOf({ card }: CardParts): HTMLElement | null {
	return card.querySelector<HTMLElement>(`[${GROW_HERO_ATTRIBUTE}]`);
}

/** Opens or shuts the card; with reduced motion, at once. Returns what is now moving. */
function change(
	parts: CardParts,
	source: Source,
	open: boolean,
	was: Running | null,
	closed: () => void,
): Running | null {
	if (open) {
		parts.card.focus({ preventScroll: true });
	}
	if (!reducedMotion()) {
		const done = open ? () => undefined : closed;
		return growOrShrink(parts, source.origin, heroOf(parts), open, was, done);
	}
	if (!open) {
		closed();
	}
	return null;
}
