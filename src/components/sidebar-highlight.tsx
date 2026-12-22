import { useRouterState } from "@tanstack/react-router";
import { type RefObject, useEffect, useLayoutEffect, useRef, useState } from "react";
import { currentRow } from "#/components/sidebar-row.ts";
import { LIST_MOTION_EVENT, laidOutRect } from "#/lib/list-motion.ts";
import { morphMotion, reducedMotion, tripMotion } from "#/lib/motion.ts";
import { ROW_RULE } from "#/lib/page-layout.ts";
import { BROWSE_GLIDE } from "#/lib/perform-browse.ts";
import { useBrowsingLists } from "#/lib/use-perform-browse.ts";
import { cn } from "#/lib/utils.ts";

/** Where the highlight sits in the sidebar, in pixels from its top left corner. */
interface Box {
	top: number;
	left: number;
	width: number;
	height: number;
}

/** How long after a page change the highlight glides; later moves (scrolling) follow at once. */
const GLIDE_MS = 450;

/**
 * The current row's box in `aside`, cut to the part of its scrolling list that is in view. A row
 * sliding to a new place in its list counts as being there already, so the chip glides with it.
 */
function measure(aside: HTMLElement): Box | null {
	const row = currentRow(aside);
	if (!row) {
		return null;
	}
	const frame = aside.getBoundingClientRect();
	const r = laidOutRect(row);
	let top = r.top - frame.top;
	let bottom = r.bottom - frame.top;
	const list = row.closest("[data-sidebar-scroll]");
	if (list) {
		const view = list.getBoundingClientRect();
		top = Math.max(top, view.top - frame.top);
		bottom = Math.min(bottom, view.bottom - frame.top);
	}
	if (bottom <= top) {
		return null;
	}
	return { top, left: r.left - frame.left, width: r.width, height: bottom - top };
}

const sameBox = (a: Box, b: Box) =>
	a.top === b.top && a.left === b.left && a.width === b.width && a.height === b.height;

/** Where `chip` is drawn now in `aside`, which mid-glide is somewhere between two rows. */
function drawnBox(chip: HTMLElement, aside: HTMLElement): Box {
	const frame = aside.getBoundingClientRect();
	const r = chip.getBoundingClientRect();
	return { top: r.top - frame.top, left: r.left - frame.left, width: r.width, height: r.height };
}

/**
 * Glides `chip` from where it is drawn to `to`, where it is laid out. It moves on the spring and
 * takes the new row's size by scaling, so nothing is laid out again while it glides.
 */
function glide(chip: HTMLElement, from: Box, to: Box) {
	for (const running of chip.getAnimations()) {
		running.cancel();
	}
	chip.animate(
		[{ translate: `${from.left}px ${from.top}px` }, { translate: `${to.left}px ${to.top}px` }],
		tripMotion(Math.hypot(to.left - from.left, to.top - from.top)),
	);
	chip.animate(
		[{ scale: `${from.width / to.width} ${from.height / to.height}` }, { scale: "1 1" }],
		morphMotion(),
	);
}

/** Glides `chip` from `from` to `to` without a bounce, as Perform's browse highlight moves. */
function travel(chip: HTMLElement, from: Box, to: Box) {
	for (const running of chip.getAnimations()) {
		running.cancel();
	}
	chip.animate(
		[
			{
				translate: `${from.left}px ${from.top}px`,
				scale: `${from.width / to.width} ${from.height / to.height}`,
			},
			{ translate: `${to.left}px ${to.top}px`, scale: "1 1" },
		],
		BROWSE_GLIDE,
	);
}

/** How the chip moves to a new box: gliding while `gliding`, else as `place` says. */
function placing(gliding: boolean, browsing: boolean): typeof glide | "snap" | "follow" {
	if (gliding && !reducedMotion()) {
		return browsing ? travel : glide;
	}
	return browsing ? "snap" : "follow";
}

/**
 * Moves `chip`, laid out at `to` in `aside`, from `was`: gliding there with `how`, mid-glide from
 * where it is drawn now; on its row at once (`snap`), as the next step of Perform's browse knob
 * puts it; or letting a glide under way finish (`follow`), as while the sidebar scrolls.
 */
function place(
	chip: HTMLElement,
	aside: HTMLElement,
	was: Box,
	to: Box,
	how: typeof glide | "snap" | "follow",
) {
	const moving = chip.getAnimations().some((a) => a.playState === "running");
	if (how === "snap") {
		for (const running of chip.getAnimations()) {
			running.cancel();
		}
	} else if (how !== "follow") {
		how(chip, moving ? drawnBox(chip, aside) : was, to);
	}
}

/**
 * The open page's highlight: one chip behind the sidebar's rows that glides to the new row when
 * the page changes, instead of each row lighting up on its own, and with its row when the row
 * slides to a new place in its list. It follows scrolling and the sidebar being resized without a
 * glide. While Perform's browse highlight is in the lists, it carries the rule the songs' highlight has.
 */
export function SidebarHighlight({ aside }: { aside: RefObject<HTMLElement | null> }) {
	const href = useRouterState({ select: (s) => s.location.href });
	const browsing = useBrowsingLists();
	const [box, setBox] = useState<Box | null>(null);
	const [glideUntil, setGlideUntil] = useState(0);
	const chip = useRef<HTMLDivElement>(null);
	const laidOut = useRef<Box | null>(null);

	const lastPage = useRef(0);
	// biome-ignore lint/correctness/useExhaustiveDependencies: glides again each time the page changes
	useEffect(() => {
		const now = performance.now();
		const after = now - lastPage.current;
		lastPage.current = now;
		// Perform's highlight walking the lists glides as its songs' does: only a step on its own.
		if (!browsing) {
			setGlideUntil(now + GLIDE_MS);
		} else {
			setGlideUntil(after > BROWSE_GLIDE.duration ? now + BROWSE_GLIDE.duration : 0);
		}
	}, [href]);

	useEffect(() => {
		const el = aside.current;
		if (!el) {
			return;
		}
		let frame = 0;
		const update = () => {
			cancelAnimationFrame(frame);
			frame = requestAnimationFrame(() => setBox(measure(el)));
		};
		update();
		const resized = new ResizeObserver(update);
		resized.observe(el);
		const changed = new MutationObserver(update);
		changed.observe(el, {
			subtree: true,
			childList: true,
			attributes: true,
			attributeFilter: ["class"],
		});
		el.addEventListener("scroll", update, true);
		// Rows sliding into new places (one removed above) carry the chip along on the same spring.
		const follow = () => setGlideUntil(performance.now() + GLIDE_MS);
		el.addEventListener(LIST_MOTION_EVENT, follow);
		return () => {
			el.removeEventListener(LIST_MOTION_EVENT, follow);
			cancelAnimationFrame(frame);
			resized.disconnect();
			changed.disconnect();
			el.removeEventListener("scroll", update, true);
		};
	}, [aside]);

	useLayoutEffect(() => {
		const el = chip.current;
		const frame = aside.current;
		const was = laidOut.current;
		laidOut.current = box;
		if (el && frame && box && was && !sameBox(was, box)) {
			place(el, frame, was, box, placing(performance.now() < glideUntil, browsing));
		}
	}, [box, glideUntil, aside, browsing]);

	if (!box) {
		return null;
	}
	return (
		<div
			ref={chip}
			aria-hidden="true"
			className={cn(
				"-z-10 pointer-events-none absolute top-0 left-0 origin-top-left rounded-md",
				"bg-foreground/[0.07]",
				// The open list looks the same in both modes; the rule alone says the keys and the browse knob move here.
				browsing ? ROW_RULE : "shadow-[inset_0_0_0_1px_oklch(1_0_0/5%)]",
			)}
			style={{
				width: box.width,
				height: box.height,
				translate: `${box.left}px ${box.top}px`,
			}}
		/>
	);
}
