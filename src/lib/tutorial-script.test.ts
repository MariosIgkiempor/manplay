import { describe, expect, it } from "vitest";
import { CHAPTER_IDS } from "#/lib/tutorial.ts";
import {
	chapterIsBuilt,
	endsChapter,
	firstStepOf,
	nextBuiltChapter,
	TOUR_STEPS,
	type TourStep,
	yourTagId,
} from "#/lib/tutorial-script.ts";

const madeUpStep = (id: string, chapter: TourStep["chapter"]): TourStep => ({
	id,
	chapter,
	target: "library-choose",
	text: id,
	advance: { kind: "press", gesture: "click" },
});

/** Two chapters built, with a gap: home (2 steps), then analyse (1 step). */
const SCRIPT = [madeUpStep("a", "home"), madeUpStep("b", "home"), madeUpStep("c", "analyse")];

describe("TOUR_STEPS", () => {
	it("names each step once", () => {
		const ids = TOUR_STEPS.map((step) => step.id);
		expect(new Set(ids).size).toBe(ids.length);
	});

	it("keeps the chapters in their order", () => {
		const order = TOUR_STEPS.map((step) => CHAPTER_IDS.indexOf(step.chapter));
		expect(order).toEqual([...order].sort((a, b) => a - b));
	});

	it.each(
		TOUR_STEPS.map((step) => [step.id, step.text] as const),
	)("%s says one short line", (_, text) => {
		expect(text.trim()).toBe(text);
		expect(text.length).toBeGreaterThan(0);
		expect(text.length).toBeLessThanOrEqual(80);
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

describe("yourTagId", () => {
	it.each<[string, number[], number | null]>([
		["the tag made first, wherever it is listed", [3, 1, 2], 1],
		["none without tags", [], null],
	])("%s", (_, ids, expected) => {
		expect(yourTagId(ids.map((id) => ({ id })))).toBe(expected);
	});
});
