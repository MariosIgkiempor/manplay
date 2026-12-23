import { useRouterState } from "@tanstack/react-router";
import { useLayoutEffect } from "react";
import { currentRow, PAGE_LIST_ATTRIBUTE, PAGE_ROW_ATTRIBUTE } from "#/components/sidebar-row.ts";
import { tripMotion } from "#/lib/motion.ts";
import { SCREEN_FRAME } from "#/lib/page-layout.ts";

/**
 * Pages scroll past each other in the order the sidebar lists them: going to a page lower in the
 * sidebar scrolls the old page up and out as the new one comes up from below, and going higher
 * does the reverse. The pages listed between the two pass by on the way, each as a placeholder
 * card with its sidebar icon and name. This holds however the page changes (a sidebar click, ⌘K,
 * back and forward). A page with no row in the sidebar only cross-fades.
 *
 * The old page leaves as a view transition snapshot (`defaultViewTransition` in `router.tsx`, its
 * keyframes in `styles.css`); the placeholders and the new page are live elements, moved with the
 * same timing. WebKit does not draw the snapshot of the new state, so the new page is never a
 * snapshot. The page's card and the Files page's second pane move whole, one card after the other
 * with the canvas's gap between them, cut off at the canvas's edge; the sidebar and player keep
 * running.
 *
 * Everything moves by `transform` only, so the compositor runs it even while the new page is still
 * busy drawing; the placeholders are plain boxes with nothing to lay out, and the trip is short.
 */
export type PageDirection = "up" | "down";

/** Marks what moves as the page changes: the page's card and the Files page's second pane. */
export const PAGE_MOTION_ATTRIBUTE = "data-page-motion";
/** Where the direction waits on the root element for the transition's styles. */
const DIRECTION_ATTRIBUTE = "data-page-move";
/** How many cards the old page travels, for its keyframes in `styles.css`. */
const STEPS_PROPERTY = "--page-steps";
/** How long it travels, for its keyframes in `styles.css`. */
const DURATION_PROPERTY = "--page-scroll-ms";
/** Mirrors the bit `Node.compareDocumentPosition` sets when the other node comes later. */
const FOLLOWING = 4;

/** The page's direction from one sidebar row to another: down when the new row is lower. */
export function directionBetween(
	from: Pick<Node, "compareDocumentPosition"> | null,
	to: Node | null,
): PageDirection | null {
	if (from === null || to === null || from === to) {
		return null;
	}
	return from.compareDocumentPosition(to) & FOLLOWING ? "down" : "up";
}

/** Milliseconds a page change takes. */
export type ScrollMs = number;

const BASE_SCROLL_MS: ScrollMs = 380;
const SCROLL_MS_PER_PASSED_PAGE: ScrollMs = 30;
const LONGEST_SCROLL_MS: ScrollMs = 560;
/** More pages than this between the two would only blur; the rest are left out, spread evenly. */
export const MOST_PASSED_PAGES = 6;

/** A longer trip takes a little longer, but never so long that the app feels slow. */
export function scrollMsFor(passedPages: number): ScrollMs {
	return Math.min(LONGEST_SCROLL_MS, BASE_SCROLL_MS + passedPages * SCROLL_MS_PER_PASSED_PAGE);
}

/**
 * Which of `count` pages in between to show, as indexes in sidebar order: all of them when there
 * are few, otherwise `most` of them spread evenly, keeping the first and the last.
 */
export function passedPagesToShow(count: number, most: number = MOST_PASSED_PAGES): number[] {
	if (count <= most) {
		return Array.from({ length: count }, (_, i) => i);
	}
	if (most <= 1) {
		return most === 1 ? [0] : [];
	}
	return Array.from({ length: most }, (_, i) => Math.round((i * (count - 1)) / (most - 1)));
}

/** A card's height and the canvas's gap, `n` times over, as a vertical move. */
const cards = (n: number) => `translateY(calc(${n} * (100% + 0.5rem)))`;
/** Where the easing the old page's snapshot rides is left for its keyframes (`styles.css`). */
const EASING_PROPERTY = "--page-scroll-easing";

/** The sidebar rows that open a page, top to bottom; rows inside folded groups are not drawn. */
function pageRows(): HTMLElement[] {
	return [...document.querySelectorAll<HTMLElement>(`[${PAGE_ROW_ATTRIBUTE}]`)];
}

/** Where `row` (a current row, which may wrap its link) sits in `rows`, or -1. */
const indexIn = (rows: readonly HTMLElement[], row: Element) =>
	rows.findIndex((r) => r === row || row.contains(r));

/** The rows strictly between two sidebar rows, in the order the page passes them. */
function rowsBetween(from: Element, to: Element): HTMLElement[] {
	const rows = pageRows();
	const start = indexIn(rows, from);
	const end = indexIn(rows, to);
	if (start === -1 || end === -1) {
		return [];
	}
	return start < end ? rows.slice(start + 1, end) : rows.slice(end + 1, start).reverse();
}

/** How wide each faint line of a placeholder's body is, so it reads as a page of rows. */
const PLACEHOLDER_LINES = ["38%", "72%", "64%", "80%", "56%", "70%", "48%", "76%"];

/**
 * A placeholder for a page passed on the way: its card, headed by the sidebar row's icon and name
 * where the page's own title sits, over a few faint lines in place of its rows.
 */
function placeholderFor(row: HTMLElement, card: HTMLElement): HTMLElement {
	const ghost = document.createElement("div");
	ghost.setAttribute("aria-hidden", "true");
	ghost.className = `${SCREEN_FRAME} pointer-events-none absolute overflow-hidden [contain:strict]`;
	ghost.style.left = `${card.offsetLeft}px`;
	ghost.style.top = `${card.offsetTop}px`;
	ghost.style.width = `${card.offsetWidth}px`;
	ghost.style.height = `${card.offsetHeight}px`;
	ghost.style.willChange = "transform";
	const heading = document.createElement("div");
	heading.className =
		"flex min-h-12 items-center gap-2.5 border-hairline border-b px-6 font-semibold text-lg text-muted-foreground tracking-tight [&_svg]:size-4";
	const icon = row.querySelector("[role=img], svg");
	if (icon) {
		heading.append(icon.cloneNode(true));
	}
	const name = document.createElement("span");
	name.className = "truncate";
	name.textContent = row.getAttribute(PAGE_ROW_ATTRIBUTE);
	heading.append(name);
	const body = document.createElement("div");
	body.className = "space-y-4 px-6 pt-6";
	for (const width of PLACEHOLDER_LINES) {
		const line = document.createElement("div");
		line.className = "h-2.5 rounded-full bg-foreground/[0.05]";
		line.style.width = width;
		body.append(line);
	}
	ghost.append(heading, body);
	return ghost;
}

/** The pages to pass going from one row to the other, spread out when there are many. */
function passedRows(from: Element | null, to: Element | null): HTMLElement[] {
	if (from === null || to === null) {
		return [];
	}
	const between = rowsBetween(from, to);
	return passedPagesToShow(between.length).flatMap((i) => between[i] ?? []);
}

/** Leaves the direction, and how far and long the old page travels, for its keyframes. */
function markDirection(direction: PageDirection | null, steps: number, duration: ScrollMs) {
	const root = document.documentElement;
	if (direction === null) {
		root.removeAttribute(DIRECTION_ATTRIBUTE);
		return;
	}
	root.setAttribute(DIRECTION_ATTRIBUTE, direction);
	root.style.setProperty(STEPS_PROPERTY, String(steps));
	root.style.setProperty(DURATION_PROPERTY, `${duration}ms`);
}

/**
 * Sends a placeholder over the page's card for each passed page, on the canvas that clips the
 * card. `sign` is 1 when the strip moves up; each removes itself once it has gone by.
 */
function sendPlaceholders(
	passed: readonly HTMLElement[],
	card: HTMLElement | undefined,
	sign: number,
	timing: KeyframeAnimationOptions,
): HTMLElement[] {
	const canvas = card?.parentElement;
	if (!(card && canvas)) {
		return [];
	}
	const steps = passed.length + 1;
	return passed.map((passedRow, i) => {
		const ghost = placeholderFor(passedRow, card);
		canvas.append(ghost);
		const place = sign * (i + 1);
		const travel = [{ transform: cards(place) }, { transform: cards(place - sign * steps) }];
		const remove = () => ghost.remove();
		ghost.animate(travel, timing).finished.then(remove, remove);
		return ghost;
	});
}

/** Whether two rows are in the page now and in the same list: only those say which way to go. */
const inOneList = (a: Element | null, b: Element | null) =>
	a?.isConnected === true &&
	a.closest(`[${PAGE_LIST_ATTRIBUTE}]`) === b?.closest(`[${PAGE_LIST_ATTRIBUTE}]`);

/** The open page's sidebar row as the last page change left it. */
let previousRow: Element | null = null;

/**
 * Moves the page each time the path changes. It runs while the router is still inside the view
 * transition's update: the old page's snapshot is taken, the sidebar has marked the new page's row,
 * and the transition has not yet started its animations, so the styles see the direction in time.
 */
export function usePageDirection() {
	// The rendered page's path. The location changes as soon as a navigation starts, before the
	// transition has taken its snapshot of the old page; the matches change only once the new page
	// is committed, inside the transition's update.
	const path = useRouterState({ select: (s) => s.matches.at(-1)?.pathname });
	// biome-ignore lint/correctness/useExhaustiveDependencies: runs again each time the page changes
	useLayoutEffect(() => {
		const row = currentRow(document);
		const from = inOneList(previousRow, row) ? previousRow : null;
		const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
		const direction = still ? null : directionBetween(from, row);
		previousRow = row;
		const passed = direction === null ? [] : passedRows(from, row);
		const steps = passed.length + 1;
		const duration = scrollMsFor(passed.length);
		markDirection(direction, steps, duration);
		// Down: the strip moves up, so what comes later starts lower.
		const sign = direction === "down" ? 1 : -1;
		const moving = [...document.querySelectorAll<HTMLElement>(`[${PAGE_MOTION_ATTRIBUTE}]`)];
		const card = moving.find((el) => el.getAttribute(PAGE_MOTION_ATTRIBUTE) === "page");
		// The strip rides the morph spring, its swing past the page capped for a long trip.
		const { easing } = tripMotion(steps * (card?.offsetHeight ?? 0));
		document.documentElement.style.setProperty(EASING_PROPERTY, easing);
		const timing = { duration, easing };
		const arrivals = moving.map((el) => {
			// Unnamed for the new state, so the transition leaves the live page alone.
			el.style.viewTransitionName = "none";
			if (direction === null) {
				return null;
			}
			return el.animate([{ transform: cards(sign * steps) }, { transform: "none" }], timing);
		});
		const ghosts = sendPlaceholders(passed, card, sign, timing);
		// Named again once the transition is over, so the next page change can snapshot it.
		const rename = window.setTimeout(() => {
			for (const el of moving) {
				el.style.removeProperty("view-transition-name");
			}
		}, duration + 100);
		return () => {
			window.clearTimeout(rename);
			for (const arrival of arrivals) {
				arrival?.finish();
			}
			for (const ghost of ghosts) {
				ghost.remove();
			}
			for (const el of moving) {
				el.style.removeProperty("view-transition-name");
			}
		};
	}, [path]);
}
