import { type RefObject, useCallback, useEffect, useLayoutEffect, useState } from "react";
import { isTyping } from "#/lib/keyboard.ts";
import { handFocusBack, modalOpen, useKeyScope } from "#/lib/keys.ts";
import { LEAVE_MOTION, reducedMotion, TRAVEL_MOTION } from "#/lib/motion.ts";
import { nextSidebarView, type SidebarMove, type SidebarView } from "#/lib/sidebar-view.ts";
import { loadFlag, saveFlag } from "#/lib/use-pane-width.ts";

const COLLAPSED_KEY = "manplay.sidebar-collapsed";
/** How long the pointer may be off a peek before it leaves, so a corner can be cut on the way. */
const PEEK_GRACE_MS = 300;

/** How the sidebar shows, and what changes it. Folded or not is remembered; a peek is not. */
export function useSidebarView(): [SidebarView, (move: SidebarMove) => void] {
	const [view, setView] = useState<SidebarView>("open");
	useEffect(() => setView(loadFlag(COLLAPSED_KEY) ? "folded" : "open"), []);
	const move = useCallback((by: SidebarMove) => {
		setView((now) => nextSidebarView(now, by));
		if (by === "fold" || by === "unfold") {
			saveFlag(COLLAPSED_KEY, by === "fold");
		}
	}, []);
	return [view, move];
}

/** Whether something in the peeking `pane` is in use, wherever the pointer is. */
const inUse = (pane: HTMLElement) =>
	modalOpen() || (isTyping(document.activeElement) && pane.contains(document.activeElement));

/** Whether the pointer is over `pane` where it is laid out, also while it is still sliding there. */
function isOver(pane: HTMLElement, { clientX, clientY }: PointerEvent): boolean {
	const rail = pane.offsetParent?.getBoundingClientRect();
	return (
		rail !== undefined &&
		clientX <= rail.left + pane.offsetWidth &&
		clientY >= rail.top &&
		clientY <= rail.bottom
	);
}

/**
 * Lets go of a peek once the pointer has been off `pane` for a moment, or at once on Escape. A
 * press held down (a drag, the edge being moved), an open menu or question and a field being typed
 * in keep it until they are done.
 */
export function useLeavePeek(
	pane: RefObject<HTMLElement | null>,
	view: SidebarView,
	move: (by: SidebarMove) => void,
) {
	const peeking = view === "peeking";
	useKeyScope(
		peeking
			? {
					name: "put the peeking sidebar away",
					layer: "overlay",
					onKey: (e) => {
						if (e.key !== "Escape") {
							return false;
						}
						move("leave");
						return true;
					},
				}
			: null,
	);
	useEffect(() => {
		if (!peeking) {
			return;
		}
		let held = false;
		let waiting: ReturnType<typeof setInterval> | undefined;
		const stay = () => {
			clearInterval(waiting);
			waiting = undefined;
		};
		const leaveSoon = () => {
			waiting ??= setInterval(() => {
				if (!(held || (pane.current && inUse(pane.current)))) {
					move("leave");
				}
			}, PEEK_GRACE_MS);
		};
		const follow = (e: PointerEvent) => {
			held = e.buttons !== 0;
			if (pane.current && isOver(pane.current, e)) {
				stay();
			} else {
				leaveSoon();
			}
		};
		const events = ["pointermove", "pointerdown", "pointerup"] as const;
		const page = document.documentElement;
		for (const event of events) {
			document.addEventListener(event, follow, true);
		}
		page.addEventListener("pointerleave", leaveSoon);
		return () => {
			stay();
			for (const event of events) {
				document.removeEventListener(event, follow, true);
			}
			page.removeEventListener("pointerleave", leaveSoon);
		};
	}, [peeking, pane, move]);
}

/**
 * Slides a peek in from the window's edge over the rail, and back out. `moving` are the pane and
 * the edge it is resized by. On its way it takes no presses: what is under the pointer there is
 * not yet, or no longer, what someone meant to press.
 */
export function usePeekSlide(
	pane: RefObject<HTMLElement | null>,
	edge: RefObject<HTMLElement | null>,
	view: SidebarView,
	move: (by: SidebarMove) => void,
) {
	useLayoutEffect(() => {
		const el = pane.current;
		if (el === null || !(view === "peeking" || view === "leaving")) {
			return;
		}
		const leaving = view === "leaving";
		const gone = () => {
			if (leaving) {
				const focused = el.contains(document.activeElement);
				move("gone");
				if (focused) {
					handFocusBack(null);
				}
			}
		};
		if (reducedMotion()) {
			gone();
			return;
		}
		const away = { translate: `${-el.offsetWidth}px 0` };
		const here = { translate: "0 0" };
		const frames = leaving ? [here, away] : [away, here];
		const timing = leaving ? { ...LEAVE_MOTION, fill: "forwards" as const } : TRAVEL_MOTION;
		const slides = [el, edge.current].flatMap((moving) => moving?.animate(frames, timing) ?? []);
		el.style.pointerEvents = "none";
		const settle = () => el.style.removeProperty("pointer-events");
		const [slide] = slides;
		if (slide) {
			slide.onfinish = () => {
				settle();
				gone();
			};
		}
		return () => {
			settle();
			for (const running of slides) {
				running.cancel();
			}
		};
	}, [view, pane, edge, move]);
}
