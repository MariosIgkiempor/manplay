import { describe, expect, it } from "vitest";
import { CHAPTER_IDS, type LibraryFacts } from "#/lib/tutorial.ts";
import { EMPTY_LIBRARY_FACTS } from "#/lib/tutorial-facts-fixture.ts";
import type { StepAdvance, TourStep } from "#/lib/tutorial-script.ts";
import {
	chapterIsBuilt,
	endsChapter,
	firstStepOf,
	nextBuiltChapter,
	stepAfterMade,
	TUTORIALS,
	tutorialFor,
} from "#/lib/tutorials.ts";

const PRESS: StepAdvance = { kind: "press", gesture: "click" };

const madeUpStep = (
	id: string,
	chapter: TourStep["chapter"],
	advance: StepAdvance = PRESS,
): TourStep => ({ id, chapter, target: "library-choose", text: id, advance });

/** Two chapters built, with a gap: home (2 steps), then analyse (1 step). */
const SCRIPT = [madeUpStep("a", "home"), madeUpStep("b", "home"), madeUpStep("c", "analyse")];

describe.each([TUTORIALS.computer, TUTORIALS.phone])("the $device's tutorial", (tutorial) => {
	const { chapters, steps } = tutorial;

	it("names each step once", () => {
		const ids = steps.map((step) => step.id);
		expect(new Set(ids).size).toBe(ids.length);
	});

	it("has a step in each of its chapters, and none outside them", () => {
		expect([...new Set(steps.map((step) => step.chapter))]).toEqual(chapters.map(({ id }) => id));
	});

	it("keeps the chapters in their order", () => {
		const order = chapters.map(({ id }) => CHAPTER_IDS.indexOf(id));
		expect(order).toEqual([...order].sort((a, b) => a - b));
	});

	it.each(
		steps.map((step) => [step.id, step.text] as const),
	)("%s says one short line", (_, text) => {
		expect(text.trim()).toBe(text);
		expect(text.length).toBeGreaterThan(0);
		expect(text.length).toBeLessThanOrEqual(80);
	});
});

describe("the phone's steps", () => {
	const { steps } = TUTORIALS.phone;
	const afterMade = steps.filter((step, index) => {
		const before = steps[index - 1];
		return before?.advance.kind === "made" && before.chapter === step.chapter;
	});

	it.each(
		afterMade.map((step) => [step.id, step] as const),
	)("%s can start with the last step's sheet shut", (_, step) => {
		// It names its page, or is over at once without what the steps before it opened.
		expect(step.route !== undefined || step.advance.kind === "device").toBe(true);
	});
});

describe("tutorialFor", () => {
	it.each<["folder" | "streamed", boolean, string | null]>([
		["folder", false, "computer"],
		["folder", true, "computer"],
		["streamed", true, "phone"],
		["streamed", false, null],
	])("songs %s, phone layout %s: %s", (songs, phoneLayout, device) => {
		expect(tutorialFor({ songs }, phoneLayout)?.device ?? null).toBe(device);
	});
});

describe("chapter helpers", () => {
	it.each<[TourStep["chapter"], boolean, number]>([
		["home", true, 0],
		["import", false, 0],
		["analyse", true, 2],
	])("%s: built %s, starts at %i", (chapter, built, first) => {
		expect(chapterIsBuilt(chapter, SCRIPT)).toBe(built);
		expect(firstStepOf(chapter, SCRIPT)).toBe(first);
	});

	it.each<[number, boolean]>([
		[0, false],
		[1, true],
		[2, true],
		[3, false],
	])("step %i ends its chapter: %s", (index, ends) => {
		expect(endsChapter(index, SCRIPT)).toBe(ends);
	});

	it.each<[TourStep["chapter"], TourStep["chapter"] | null]>([
		["home", "analyse"],
		["import", "analyse"],
		["analyse", null],
		["export", null],
	])("after %s comes %s", (chapter, next) => {
		expect(nextBuiltChapter(chapter, SCRIPT)).toBe(next);
	});
});

describe("stepAfterMade", () => {
	const steps = [
		madeUpStep("press", "organise"),
		madeUpStep("page", "organise", { kind: "page", opened: () => false }),
		madeUpStep("tag", "organise", { kind: "made", made: ({ tags }) => tags > 0 }),
		madeUpStep("device", "organise", { kind: "device", reached: () => false }),
		madeUpStep("song", "organise", {
			kind: "made",
			made: ({ songs }, atStart) => songs > atStart.songs,
		}),
		madeUpStep("last press", "organise"),
		madeUpStep("next chapter's", "group", { kind: "made", made: () => true }),
	];
	const TAG = { tags: 1 };
	const SONG = { songs: 1 };

	it.each<[string, number, Partial<LibraryFacts>, number]>([
		["nothing made: stays", 0, {}, 0],
		["what its presses lead to is made elsewhere: past all of them", 0, TAG, 3],
		["the same from a page on the way", 1, TAG, 3],
		["its own is made: the next", 2, TAG, 3],
		["never past a step that waits for this device", 3, SONG, 3],
		["against the library as the step found it", 4, SONG, 5],
		["never on what the next chapter makes", 5, TAG, 5],
		["past the script's end: stays", 7, TAG, 7],
	])("%s", (_, index, now, expected) => {
		const facts = { ...EMPTY_LIBRARY_FACTS, ...now };
		expect(stepAfterMade(index, steps, facts, EMPTY_LIBRARY_FACTS)).toBe(expected);
	});
});
