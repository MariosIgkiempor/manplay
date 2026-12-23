import { type RefCallback, useCallback } from "react";
import { shrinkBack } from "#/lib/use-grow-from-action.ts";

/** How long something takes to fade away once it has closed. */
export const EXIT_MS = 140;

/** A dialog's card shrinks back a touch as it fades. */
export const CARD_EXIT: Keyframe[] = [{ scale: 1 }, { scale: 0.97 }];

/** How a part was drawn as it closed, which its exit starts from: part way in, it does not jump. */
interface DrawnAs {
	opacity: string;
	scale: string;
	translate: string;
	transform: string;
}

function drawnNow(element: HTMLElement): DrawnAs {
	const { opacity, scale, translate, transform } = getComputedStyle(element);
	return { opacity, scale: scale === "none" ? "1" : scale, translate, transform };
}

/**
 * `exit` played from how the part is drawn now: still part faded or moved by its entrance, it
 * stays so as it leaves, and it shrinks from the size it had got to.
 */
function fromNow(exit: Keyframe[], now: DrawnAs): Keyframe[] {
	const held: Keyframe = {
		opacity: now.opacity,
		translate: now.translate,
		transform: now.transform,
	};
	return exit.map((frame, index) => ({
		...held,
		...frame,
		...(index === 0 && "scale" in frame ? { scale: now.scale } : {}),
	}));
}

/**
 * Leaves a copy of `element` on the page for `EXIT_MS` and fades it out. Each child marked
 * `data-exit` also plays `exit`, or, when it grew out of a control (`useGrowFromAction`), shrinks
 * back into it. The copy goes on the body, so one placed inside a part of the page is pinned where
 * it was; a window-wide overlay (`fixed inset-0`) stays as it is.
 */
function fadeAway(element: HTMLElement, exit: Keyframe[]) {
	if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
		return;
	}
	const parts = [...element.querySelectorAll<HTMLElement>("[data-exit]")];
	// Read now, while it is still drawn: one closed as it opened leaves from where it had got to.
	const drawn = parts.map(drawnNow);
	const opacity = getComputedStyle(element).opacity;
	const copy = element.cloneNode(true);
	const floats = getComputedStyle(element).position === "fixed";
	const around = element.parentElement;
	// Read now, while it is still laid out where it was.
	if (copy instanceof HTMLElement && !floats) {
		const box = element.getBoundingClientRect();
		Object.assign(copy.style, {
			position: "fixed",
			inset: "auto",
			margin: "0",
			left: `${box.left}px`,
			top: `${box.top}px`,
			width: `${box.width}px`,
			height: `${box.height}px`,
		});
	}
	// Checked after the commit: still in the page means React only re-ran its refs (StrictMode
	// does that once in development), so it has not really gone.
	queueMicrotask(() => {
		if (element.isConnected || !(copy instanceof HTMLElement)) {
			return;
		}
		// Gone with the page it was on: a copy would lie over the next one.
		if (!(floats || around?.isConnected)) {
			return;
		}
		putBack(copy);
		const animations = playExit(copy, parts, drawn, exit, opacity);
		void Promise.allSettled(animations.map((a) => a.finished)).then(() => copy.remove());
	});
}

/** Puts the copy on the page as a picture only: it takes no presses and opens nothing again. */
function putBack(copy: HTMLElement) {
	copy.inert = true;
	copy.style.pointerEvents = "none";
	copy.setAttribute("aria-hidden", "true");
	for (const part of [copy, ...copy.querySelectorAll<HTMLElement>("*")]) {
		// Put back in the page, its entrance animations would play again.
		part.style.animation = "none";
		// Nor should it count as an open dialog to the page's shortcuts.
		part.removeAttribute("role");
	}
	document.body.appendChild(copy);
}

/**
 * Plays the copy's exit: each `data-exit` part shrinks back into what it grew out of or plays
 * `exit`, and the rest fades.
 */
function playExit(
	copy: HTMLElement,
	parts: readonly HTMLElement[],
	drawn: readonly DrawnAs[],
	exit: Keyframe[],
	opacity: string,
): Animation[] {
	const options = { duration: EXIT_MS, easing: "ease-in", fill: "forwards" } as const;
	const animations: Animation[] = [];
	const shrinking: HTMLElement[] = [];
	copy.querySelectorAll<HTMLElement>("[data-exit]").forEach((part, index) => {
		const original = parts[index];
		const back = original ? shrinkBack(original, part) : null;
		if (back) {
			shrinking.push(part);
			animations.push(...back);
		} else {
			animations.push(part.animate(fromNow(exit, drawn[index] ?? drawnNow(part)), options));
		}
	});
	const fade: Keyframe[] = [{ opacity }, { opacity: 0 }];
	if (shrinking.length === 0) {
		return [...animations, copy.animate(fade, options)];
	}
	// Fading the whole copy would take the shrinking card with it before it got home: only what
	// is round it (the dimmed window) fades.
	for (const child of copy.children) {
		if (child instanceof HTMLElement && !shrinking.some((part) => child.contains(part))) {
			animations.push(child.animate(fade, options));
		}
	}
	return animations;
}

/**
 * A ref for a modal overlay, or anything else that floats over the page, that lets it fade out
 * after React removes it, so its owner can drop it at once and it still closes smoothly. The copy
 * left behind takes no presses.
 */
export function useExitGhost(exit: Keyframe[] = CARD_EXIT): RefCallback<HTMLElement> {
	return useCallback(
		(element: HTMLElement | null) => (element === null ? undefined : () => fadeAway(element, exit)),
		[exit],
	);
}
