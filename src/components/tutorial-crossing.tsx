import { Compass, Library } from "lucide-react";
import { useLayoutEffect, useRef } from "react";
import { BurstingTick, useCelebrationParts } from "#/components/bursting-tick.tsx";
import { type CelebrationParts, celebrate } from "#/lib/celebrate-motion.ts";
import { HOLD_MS, LEAVE_MOTION, reducedMotion, TRAVEL_MOTION } from "#/lib/motion.ts";
import type { Chapter } from "#/lib/tutorial.ts";
import { TUTORIAL_OVERLAY } from "#/lib/tutorial-script.ts";
import {
	type Crossing,
	type CrossingPhase,
	crossingLifted,
	useCrossing,
} from "#/lib/tutorial-transition.ts";
import { useTutorial } from "#/lib/use-tutorial.ts";

/** What the cover says on the way: the chapter starting, or the library being gone back to. */
function caption(
	crossing: Crossing,
	chapters: readonly Chapter[],
): { title: string; detail: string | null } {
	const chapterIndex = chapters.findIndex((candidate) => candidate.id === crossing.chapter);
	const chapter = chapters[chapterIndex];
	if (crossing.kind === "enter" && chapter !== undefined) {
		return { title: chapter.title, detail: `Chapter ${chapterIndex + 1} · a made-up library` };
	}
	return { title: "Back to your library", detail: null };
}

/** How far the badge grows as it zooms off, so the window seems to go through it. */
const ZOOM_THROUGH = "1.6";

/**
 * Draws the cover in and lands the badge on it with the celebration's burst, holds it there to be
 * read, then zooms the badge off before the reload: the page shown while the window reloads is
 * the bare cover's colour, so the reload itself cannot be seen.
 */
function cover(panel: HTMLElement, parts: CelebrationParts, covered: () => void) {
	if (reducedMotion()) {
		covered();
		return;
	}
	const fading = panel.animate([{ opacity: 0 }, { opacity: 1 }], TRAVEL_MOTION).finished;
	void Promise.all([fading, celebrate(parts)])
		.then(() => new Promise((held) => setTimeout(held, HOLD_MS)))
		.then(
			() =>
				parts.card.animate(
					[
						{ scale: "1", opacity: 1 },
						{ scale: ZOOM_THROUGH, opacity: 0 },
					],
					{ ...LEAVE_MOTION, fill: "forwards" },
				).finished,
		)
		.then(covered)
		.catch(() => undefined);
}

/** Lifts the bare cover off the page now ready under it, once that page has been drawn. */
function lift(panel: HTMLElement) {
	if (reducedMotion()) {
		crossingLifted();
		return;
	}
	requestAnimationFrame(() => {
		void panel
			.animate([{ opacity: 1 }, { opacity: 0 }], { ...TRAVEL_MOTION, fill: "forwards" })
			.finished.then(crossingLifted)
			.catch(crossingLifted);
	});
}

function useCrossingMotion(state: CrossingPhase) {
	const panel = useRef<HTMLDivElement>(null);
	const badge = useCelebrationParts();
	// biome-ignore lint/correctness/useExhaustiveDependencies: moves once per phase; the parts are refs
	useLayoutEffect(() => {
		const parts = badge.parts();
		if (state.phase === "covering" && panel.current !== null && parts !== null) {
			cover(panel.current, parts, state.covered);
		} else if (state.phase === "lifting" && panel.current !== null) {
			lift(panel.current);
		}
	}, [state]);
	return { panel, badge };
}

/**
 * The cover over the window while it goes into or out of the tutorial: the colour of the window
 * before the app draws, with a badge saying where it is going while it covers. Drawn in before
 * the reload and lifted once the page under it is ready.
 */
export function TutorialCrossing() {
	const state = useCrossing();
	const { panel, badge } = useCrossingMotion(state);
	const tutorial = useTutorial();
	if (state.phase === "clear") {
		return null;
	}
	const { title, detail } = caption(state.crossing, tutorial?.chapters ?? []);
	const Icon = state.crossing.kind === "enter" ? Compass : Library;
	return (
		<div
			ref={panel}
			{...TUTORIAL_OVERLAY}
			className="fixed inset-0 z-[400] grid place-items-center bg-canvas"
			aria-live="polite"
		>
			{state.phase === "covering" && (
				<div ref={badge.card} className="flex flex-col items-center text-center">
					<BurstingTick refs={badge} size="window">
						<Icon className="size-14" />
					</BurstingTick>
					<span ref={badge.collect(badge.words, 0)} className="mt-8 font-semibold text-4xl">
						{title}
					</span>
					{detail !== null && (
						<span
							ref={badge.collect(badge.words, 1)}
							className="mt-3 text-lg text-muted-foreground"
						>
							{detail}
						</span>
					)}
				</div>
			)}
		</div>
	);
}
