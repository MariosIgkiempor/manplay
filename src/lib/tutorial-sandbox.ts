import { z } from "zod";
import { CHAPTER_IDS, type ChapterId } from "#/lib/tutorial.ts";
import { crossWith } from "#/lib/tutorial-transition.ts";

/**
 * The tutorial's sandbox: while it is on, the window runs on the fake backend with a made-up
 * library, so nothing the tutorial has you do reaches your own. It holds the chapter it started
 * at, and lasts until it is left or the window is closed (sessionStorage). Entering and leaving
 * reload the window, since the backend is chosen before the app starts.
 */

const SANDBOX_KEY = "manplay.tutorial-sandbox";

const startSchema = z.enum(CHAPTER_IDS);

/** The chapter the sandbox started at, or null when the app runs on the real library. */
export function tutorialSandboxStart(): ChapterId | null {
	try {
		const parsed = startSchema.safeParse(sessionStorage.getItem(SANDBOX_KEY));
		return parsed.success ? parsed.data : null;
	} catch {
		return null;
	}
}

export function inTutorialSandbox(): boolean {
	return tutorialSandboxStart() !== null;
}

function restartAt(start: ChapterId | null, path: string) {
	try {
		if (start === null) {
			sessionStorage.removeItem(SANDBOX_KEY);
		} else {
			sessionStorage.setItem(SANDBOX_KEY, start);
		}
	} catch {
		return;
	}
	// The website's demo is served under a base path (/demo/), which a bare path would leave.
	window.location.assign(`${import.meta.env.BASE_URL.replace(/\/$/, "")}${path}`);
}

/** Starts the tutorial at `chapter`, on a made-up library built up to that chapter. */
export function enterTutorialSandbox(chapter: ChapterId) {
	crossWith({ kind: "enter", chapter }, () => restartAt(chapter, "/"));
}

/** Goes back to your own library, at the tutorial's index. */
export function leaveTutorialSandbox() {
	crossWith({ kind: "leave", chapter: tutorialSandboxStart() }, () =>
		restartAt(null, "/getting-started"),
	);
}
