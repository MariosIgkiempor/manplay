import { describe, expect, it } from "vitest";
import { walkGaps } from "#/harness/tutorial-walk.ts";
import { TOUR_STEPS, type TourStep } from "#/lib/tutorial-script.ts";

const madeUpStep = (id: string, advance: TourStep["advance"]): TourStep => ({
	id,
	chapter: "home",
	target: "library-choose",
	text: id,
	advance,
});

describe("walkGaps", () => {
	it("finds none in the script: every step can be walked", () => {
		expect(walkGaps()).toEqual([]);
	});

	it.each<[string, TourStep["advance"], boolean]>([
		["a press", { kind: "press", gesture: "click" }, false],
		["a right-click", { kind: "press", gesture: "contextmenu" }, false],
		["a state nobody said how to reach", { kind: "reached", reached: () => true }, true],
	])("a new step that ends on %s", (_, advance, isGap) => {
		const gaps = walkGaps([...TOUR_STEPS, madeUpStep("home.new", advance)]);
		expect(gaps.some((gap) => gap.startsWith("home.new"))).toBe(isGap);
	});

	it("names a line left behind for a step that is gone", () => {
		const without = TOUR_STEPS.filter((step) => step.id !== "share.history");
		expect(walkGaps(without)).toEqual(["share.history is in STEP_ACTIONS but is no step"]);
	});
});
