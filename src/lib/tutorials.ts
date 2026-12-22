import type { Device } from "#/lib/api.ts";
import {
	CHAPTER_IDS,
	type Chapter,
	type ChapterId,
	COMPUTER_CHAPTERS,
	type LibraryFacts,
	PHONE_CHAPTERS,
} from "#/lib/tutorial.ts";
import { PHONE_STEPS } from "#/lib/tutorial-phone-script.ts";
import { COMPUTER_STEPS, type TourStep } from "#/lib/tutorial-script.ts";

/** What a tutorial can be for: each does the app's work its own way. */
export type TutorialDevice = "computer" | "phone";

/** One device's tutorial: the chapters it has, and its steps through all of them, in order. */
export interface Tutorial {
	device: TutorialDevice;
	chapters: readonly Chapter[];
	steps: readonly TourStep[];
}

export const TUTORIALS: Readonly<Record<TutorialDevice, Tutorial>> = {
	computer: { device: "computer", chapters: COMPUTER_CHAPTERS, steps: COMPUTER_STEPS },
	phone: { device: "phone", chapters: PHONE_CHAPTERS, steps: PHONE_STEPS },
};

/**
 * The tutorial for this device; null where there is none: an iPad streams its songs as an iPhone
 * does, in a computer's layout, where neither's steps can be done.
 */
export function tutorialFor({ songs }: Pick<Device, "songs">, phoneLayout: boolean) {
	if (songs === "folder") {
		return TUTORIALS.computer;
	}
	return phoneLayout ? TUTORIALS.phone : null;
}

/** `id` as this tutorial tells it; undefined when it has no such chapter. */
export const chapterIn = ({ chapters }: Tutorial, id: ChapterId | null): Chapter | undefined =>
	chapters.find((chapter) => chapter.id === id);

type Steps = readonly TourStep[];

/** Whether `chapter` has steps yet: the index offers only those. */
export function chapterIsBuilt(chapter: ChapterId, steps: Steps): boolean {
	return steps.some((step) => step.chapter === chapter);
}

/** Where `chapter` starts in `steps`; the first step when it has none. */
export function firstStepOf(chapter: ChapterId, steps: Steps): number {
	return Math.max(
		0,
		steps.findIndex((step) => step.chapter === chapter),
	);
}

/** Whether the step at `index` is its chapter's last. */
export function endsChapter(index: number, steps: Steps): boolean {
	const step = steps[index];
	return step !== undefined && steps[index + 1]?.chapter !== step.chapter;
}

/** The first chapter after `chapter` that has steps, or null when none does yet. */
export function nextBuiltChapter(chapter: ChapterId, steps: Steps): ChapterId | null {
	const later = CHAPTER_IDS.slice(CHAPTER_IDS.indexOf(chapter) + 1);
	return later.find((id) => chapterIsBuilt(id, steps)) ?? null;
}

/**
 * The step to go on from at `index`, with the library as it is now: the one after what it and the
 * presses it leads up to are for, once that is made. So a tag made on another device, or another
 * way in the app, is not asked for again. Only presses and pages are passed over: a step that
 * waits for this device (a key given to a tag) is done here or not at all.
 */
export function stepAfterMade(
	index: number,
	steps: Steps,
	facts: LibraryFacts,
	atStart: LibraryFacts,
): number {
	const chapter = steps[index]?.chapter;
	const waitsFor = steps.findIndex(
		({ advance }, at) => at >= index && advance.kind !== "press" && advance.kind !== "page",
	);
	const step = steps[waitsFor];
	const over =
		step?.chapter === chapter && step?.advance.kind === "made" && step.advance.made(facts, atStart);
	return over ? waitsFor + 1 : index;
}
