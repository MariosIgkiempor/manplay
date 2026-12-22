import { describe, expect, it } from "vitest";
import { walkGaps } from "#/harness/tutorial-walk.ts";
import type { TourStep } from "#/lib/tutorial-script.ts";
import { TUTORIALS } from "#/lib/tutorials.ts";

const madeUpStep = (id: string, advance: TourStep["advance"]): TourStep => ({
	id,
	chapter: "home",
	target: "library-choose",
	text: id,
	advance,
});

describe("walkGaps", () => {
	it.each([
		"computer",
		"phone",
	] as const)("finds none in the %s's: each step can be walked", (on) => {
		expect(walkGaps(on)).toEqual([]);
	});

	it.each<[string, TourStep["advance"], boolean]>([
		["a press", { kind: "press", gesture: "click" }, false],
		["a right-click", { kind: "press", gesture: "contextmenu" }, false],
		["a hold", { kind: "press", gesture: "hold" }, false],
		["a page nobody said how to open", { kind: "page", opened: () => true }, true],
		["something made nobody said how", { kind: "made", made: () => true }, true],
		["a state nobody said how to reach", { kind: "device", reached: () => true }, true],
	])("a new step that ends on %s", (_, advance, isGap) => {
		const steps = [...TUTORIALS.computer.steps, madeUpStep("home.new", advance)];
		const gaps = walkGaps("computer", steps);
		expect(gaps.some((gap) => gap.startsWith("home.new"))).toBe(isGap);
	});

	it("names a line left behind for a step that is gone", () => {
		const without = TUTORIALS.computer.steps.filter((step) => step.id !== "share.history");
		expect(walkGaps("computer", without)).toEqual([
			"share.history is in the computer's actions but is no step",
		]);
	});
});
