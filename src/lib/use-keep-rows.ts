import { type RefCallback, useCallback } from "react";
import { GROW_LAYER_ATTRIBUTE } from "#/lib/grow-card.ts";
import { popMotion, reducedMotion } from "#/lib/motion.ts";

/** Scrolls the page's well by `room`, and lets its content travel what it cannot scroll. */
function makeRoom(well: HTMLElement, room: number) {
	const before = well.scrollTop;
	well.scrollTop += room;
	const short = room - (well.scrollTop - before);
	if (Math.abs(short) < 1 || reducedMotion()) {
		return;
	}
	for (const part of well.children) {
		part.animate([{ translate: `0 ${-short}px` }, { translate: "0 0" }], popMotion());
	}
}

/**
 * A ref for a bar that comes and goes between the page's header and its well (what to do with the
 * chosen rows): the well scrolls by the bar's height, so the rows stay under the pointer that
 * chose one. Not on a phone, where the page scrolls whole.
 */
export function useKeepRows(): RefCallback<HTMLElement> {
	return useCallback((bar: HTMLElement | null) => {
		const well = bar?.closest("main")?.querySelector<HTMLElement>(`[${GROW_LAYER_ATTRIBUTE}]`);
		if (!(bar && well) || getComputedStyle(well).overflowY !== "auto") {
			return undefined;
		}
		makeRoom(well, bar.offsetHeight);
		return () => makeRoom(well, -bar.offsetHeight);
	}, []);
}
