import { useSyncExternalStore } from "react";
import type { Pane } from "#/lib/key-routing.ts";

/**
 * Marks a pane's outermost element: `data-pane="main"`, `"panel"` or `"player"`. A press or focus
 * inside it makes that pane the active one.
 */
export const PANE_ATTRIBUTE = "data-pane";

const PANES: ReadonlySet<string> = new Set<Pane>(["main", "panel", "player"]);

/** The page or the side panel: where the status bar's figures come from. */
export type StatusArea = Exclude<Pane, "player">;

/**
 * The pane last pressed or focused, which has the keys first (`key-routing.ts`), and of the page
 * and the side panel the one last used, whose figures the status bar shows.
 */
let active: Pane = "main";
let area: StatusArea = "main";
const listeners = new Set<() => void>();

const subscribe = (listener: () => void) => {
	listeners.add(listener);
	return () => listeners.delete(listener);
};

/** The active pane; the page when the one last used is no longer shown (no player bar on a phone). */
export function getActivePane(): Pane {
	if (active !== "main" && document.querySelector(`[${PANE_ATTRIBUTE}="${active}"]`) === null) {
		return "main";
	}
	return active;
}

function publish() {
	document.documentElement.setAttribute("data-active-pane", active);
	for (const listener of listeners) {
		listener();
	}
}

export function setActivePane(pane: Pane) {
	if (pane === active && (pane === "player" || pane === area)) {
		return;
	}
	active = pane;
	if (pane !== "player") {
		area = pane;
	}
	publish();
}

/** The side panel closed: if it was in use, the page is now. */
export function leavePanel() {
	if (active !== "panel" && area !== "panel") {
		return;
	}
	area = "main";
	if (active === "panel") {
		active = "main";
	}
	publish();
}

/** Of the page and the side panel, the one last used. */
export function useStatusArea(): StatusArea {
	return useSyncExternalStore(
		subscribe,
		() => area,
		() => "main",
	);
}

/** The pane an element is in, or null outside every pane (the sidebar, a menu on the body). */
export function paneOf(target: EventTarget | null): Pane | null {
	const pane =
		target instanceof Element
			? target.closest(`[${PANE_ATTRIBUTE}]`)?.getAttribute(PANE_ATTRIBUTE)
			: null;
	return pane && PANES.has(pane) ? (pane as Pane) : null;
}

/**
 * Makes the pane a press or a focus lands in the active one. The active pane shows on the page's
 * root element as `data-active-pane`, for the harness to read.
 */
export function trackActivePane(): () => void {
	document.documentElement.setAttribute("data-active-pane", active);
	const track = (e: Event) => {
		const pane = paneOf(e.target);
		if (pane) {
			setActivePane(pane);
		}
	};
	document.addEventListener("pointerdown", track, true);
	document.addEventListener("focusin", track, true);
	return () => {
		document.removeEventListener("pointerdown", track, true);
		document.removeEventListener("focusin", track, true);
	};
}
