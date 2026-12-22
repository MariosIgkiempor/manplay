import { useSyncExternalStore } from "react";
import { z } from "zod";
import { CHAPTER_IDS, type ChapterId } from "#/lib/tutorial.ts";

/**
 * The cover over the window while it goes into or out of the tutorial's sandbox. Going either way
 * reloads the window, so the cover is drawn in before the reload, kept up through it (what it
 * shows is carried in sessionStorage), and lifted once the page it opened on says it is ready.
 * Nothing is timed: each phase ends when its animation or the page says so.
 */

/** Which way the window is going. */
export type CrossingKind = "enter" | "leave";

export interface Crossing {
	kind: CrossingKind;
	/** The chapter being started, or the one just left. */
	chapter: ChapterId | null;
}

/**
 * `covering`: the cover is being drawn in; `covered` calls the reload once it is.
 * `waiting`: after the reload, the cover is up until the page is ready.
 * `lifting`: the cover is going away.
 * `clear`: no cover.
 */
export type CrossingPhase =
	| { phase: "covering"; crossing: Crossing; covered: () => void }
	| { phase: "waiting"; crossing: Crossing }
	| { phase: "lifting"; crossing: Crossing }
	| { phase: "clear" };

const CARRIED_KEY = "manplay.tutorial-crossing";

const crossingSchema = z.object({
	kind: z.enum(["enter", "leave"]),
	chapter: z.enum(CHAPTER_IDS).nullable(),
});

/** `raw` as a crossing carried through a reload; anything unreadable is none. */
export function parseCrossing(raw: string | null): Crossing | null {
	if (raw === null) {
		return null;
	}
	try {
		const parsed = crossingSchema.safeParse(JSON.parse(raw));
		return parsed.success ? parsed.data : null;
	} catch {
		return null;
	}
}

/** The crossing this window was reloaded in the middle of, taken so a later reload starts clear. */
function takeCarried(): Crossing | null {
	try {
		const carried = parseCrossing(sessionStorage.getItem(CARRIED_KEY));
		sessionStorage.removeItem(CARRIED_KEY);
		return carried;
	} catch {
		return null;
	}
}

let current: CrossingPhase | null = null;
const listeners = new Set<() => void>();

export function crossingNow(): CrossingPhase {
	if (current === null) {
		const carried = typeof window === "undefined" ? null : takeCarried();
		current = carried === null ? { phase: "clear" } : { phase: "waiting", crossing: carried };
	}
	return current;
}

function set(next: CrossingPhase) {
	current = next;
	for (const listener of listeners) {
		listener();
	}
}

export function onCrossingChange(listener: () => void): () => void {
	listeners.add(listener);
	return () => void listeners.delete(listener);
}

export function useCrossing(): CrossingPhase {
	return useSyncExternalStore(onCrossingChange, crossingNow, crossingNow);
}

/** Whether no cover is up: what lands on a page waits for this, so it is seen landing. */
export function useUncovered(): boolean {
	return useCrossing().phase === "clear";
}

/** Draws the cover in, then carries `crossing` through the reload `reload` starts. */
export function crossWith(crossing: Crossing, reload: () => void) {
	set({
		phase: "covering",
		crossing,
		covered: () => {
			try {
				sessionStorage.setItem(CARRIED_KEY, JSON.stringify(crossing));
			} catch {
				// Without it the window opens uncovered: the crossing is only a nicety.
			}
			reload();
		},
	});
}

/** The page the window opened on is ready to be seen: the cover lifts. */
export function crossingReady() {
	const now = crossingNow();
	if (now.phase === "waiting") {
		set({ phase: "lifting", crossing: now.crossing });
	}
}

/** The cover has gone. */
export function crossingLifted() {
	set({ phase: "clear" });
}

/** Runs `then` once no cover is up, now or when it has lifted. Returns a way to stop waiting. */
export function whenUncovered(then: () => void): () => void {
	if (crossingNow().phase === "clear") {
		then();
		return () => undefined;
	}
	const listener = () => {
		if (crossingNow().phase === "clear") {
			listeners.delete(listener);
			then();
		}
	};
	listeners.add(listener);
	return () => listeners.delete(listener);
}
