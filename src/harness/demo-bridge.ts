import type { QueryClient } from "@tanstack/react-query";
import type { useRouter } from "@tanstack/react-router";
import type { ChapterId } from "#/lib/tutorial.ts";
import { enterTutorialSandbox, leaveTutorialSandbox } from "#/lib/tutorial-sandbox.ts";
import { crossingNow, onCrossingChange } from "#/lib/tutorial-transition.ts";
import {
	type FollowingAction,
	type FollowingEvent,
	follow,
	type Href,
	pageOn,
	sameAddress,
	VISITOR_LEADS,
} from "./demo-following.ts";
import { demoFrameDevice } from "./demo-frames.ts";
import { type DemoReport, type DemoRequest, demoRequestSchema } from "./demo-protocol.ts";
import type { HarnessWindow } from "./install.ts";
import { type OwnNews, onLibraryNews } from "./shared-library.ts";

type Router = ReturnType<typeof useRouter>;
type Pixels = number;

/** How often what the page draws around the app is looked at; it is only told of a change. */
const LOOK_MS = 400;

/** Within the app's outermost rows of pixels, for the colours it has at its top and foot. */
const EDGE: Pixels = 2;

/** What the app shows at a point: the nearest painted background under it. */
function colourAt(y: Pixels): string | null {
	const point = document.elementFromPoint(window.innerWidth / 2, y);
	for (let element = point; element !== null; element = element.parentElement) {
		const colour = getComputedStyle(element).backgroundColor;
		if (colour !== "rgba(0, 0, 0, 0)" && colour !== "transparent") {
			return colour;
		}
	}
	return null;
}

/** Whether this window is on its way into or out of the tutorial, about to load again. */
const isCrossing = () => crossingNow().phase === "covering";

/** The chapter going on here, from the press that starts it to the press that leaves it. */
function chapterHere(): ChapterId | null {
	const now = crossingNow();
	if (now.phase === "covering") {
		return now.crossing.kind === "enter" ? now.crossing.chapter : null;
	}
	return (window as HarnessWindow).__harness?.chapter() ?? null;
}

/** What the page draws around a computer: its window's title. */
function aroundComputer(): DemoReport[] {
	const title = document.querySelector("main h1, main h2, h1")?.textContent.trim();
	return [{ type: "dubpl8-demo:title", device: "computer", title: title || null }];
}

/** What the page draws around a phone: the bars above and below the app, in the app's colours. */
function aroundPhone(): DemoReport[] {
	const [top, bottom] = [colourAt(EDGE), colourAt(window.innerHeight - EDGE)];
	if (top === null || bottom === null) {
		return [];
	}
	const text = getComputedStyle(document.body).color;
	return [{ type: "dubpl8-demo:bars", device: "iphone", top, bottom, text }];
}

/** Tells the website's page `report`, whoever else may hold this frame. */
const report = (message: DemoReport) => window.parent.postMessage(message, window.location.origin);

/** What of the app the bridge works with. */
export interface DemoApp {
	router: Router;
	queryClient: QueryClient;
}

/**
 * Keeps this frame of the website's demo in step with the page around it: tells it where the
 * visitor goes and what to draw around the app, and does what it asks. Returns how to stop. Does
 * nothing in a window of its own.
 */
export function connectDemoBridge({ router, queryClient }: DemoApp): () => void {
	const device = demoFrameDevice();
	if (device === null) {
		return () => undefined;
	}

	const act = (action: FollowingAction) => {
		switch (action.kind) {
			case "report":
				report({ type: "dubpl8-demo:route", device, href: action.href });
				return;
			case "goTo":
				void router.navigate({ href: action.href, state: { phoneOwnTab: true } });
				return;
			case "startChapter":
				enterTutorialSandbox(action.chapter);
				return;
			case "leaveChapter":
				leaveTutorialSandbox();
		}
	};
	let following = VISITOR_LEADS;
	const note = (event: FollowingEvent) => {
		const next = follow(device, following, event);
		following = next.following;
		if (next.action !== null) {
			act(next.action);
		}
	};
	const followTo = (page: Href | null) => {
		if (page !== null && !sameAddress(page, router.latestLocation.href)) {
			note({ kind: "followed", href: page });
		}
	};
	const hear: Record<OwnNews, () => void> = {
		changed: () => void queryClient.invalidateQueries(),
		// The computer has another library now, and what this phone has open, plays or can go back
		// to in any tab is of the old one. One on its way into a chapter loads again anyway.
		restarted: () => {
			if (!isCrossing()) {
				window.location.replace(import.meta.env.BASE_URL);
			}
		},
	};
	const answer = (request: DemoRequest) => {
		switch (request.type) {
			case "dubpl8-demo:follow":
				followTo(pageOn(device, request.href));
				return;
			case "dubpl8-demo:start-chapter":
				enterTutorialSandbox(request.chapter);
				return;
			case "dubpl8-demo:chapter-beside":
				// Told again once this window has loaded.
				if (!isCrossing()) {
					note({ kind: "chapterBeside", chapter: request.chapter });
				}
		}
	};

	const shown = new Map<DemoReport["type"], string>();
	const look = () => {
		const chapter = chapterHere();
		if (following.chapters.here !== chapter) {
			note({ kind: "chapterHere", chapter });
		}
		const around = device === "computer" ? aroundComputer() : aroundPhone();
		for (const seen of [
			{ type: "dubpl8-demo:chapter", device, chapter } satisfies DemoReport,
			...around,
		]) {
			const now = JSON.stringify(seen);
			if (shown.get(seen.type) !== now) {
				shown.set(seen.type, now);
				report(seen);
			}
		}
	};

	const stopped = new AbortController();
	const { signal } = stopped;
	window.addEventListener(
		"message",
		(event) => {
			if (event.source !== window.parent || event.origin !== window.location.origin) {
				return;
			}
			const request = demoRequestSchema.safeParse(event.data);
			if (request.success) {
				answer(request.data);
			}
		},
		{ signal },
	);
	const touched = () => note({ kind: "touched" });
	// A link pressed with Enter is a click, and the command palette is typed in.
	for (const press of ["pointerdown", "click", "input"] as const) {
		document.addEventListener(press, touched, { capture: true, passive: true, signal });
	}
	const stopHearing = router.subscribe("onResolved", ({ toLocation, hrefChanged }) => {
		if (hrefChanged) {
			note({ kind: "arrived", href: toLocation.href });
		}
	});
	const stopCrossing = onCrossingChange(look);
	const stopNews = onLibraryNews((news) => hear[news]());
	const looking = setInterval(look, LOOK_MS);
	report({ type: "dubpl8-demo:ready", device });
	look();

	return () => {
		stopped.abort();
		stopHearing();
		stopCrossing();
		stopNews();
		clearInterval(looking);
	};
}
