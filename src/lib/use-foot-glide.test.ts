import { describe, expect, it } from "vitest";
import { shiftDown, startOfGlide } from "#/lib/use-foot-glide.ts";

describe("shiftDown", () => {
	it.each([
		{ name: "at rest", translate: "none", height: 400, down: 0 },
		{ name: "sideways only", translate: "12px", height: 400, down: 0 },
		{ name: "gliding", translate: "0px 86.5px", height: 400, down: 86.5 },
		{ name: "above its place", translate: "0px -40px", height: 400, down: -40 },
		{ name: "still rising", translate: "0px 25%", height: 400, down: 100 },
	])("$name", ({ translate, height, down }) => {
		expect(shiftDown(translate, height)).toBe(down);
	});
});

describe("startOfGlide", () => {
	it.each([
		{ name: "its foot stays as it grows", rose: 40, grew: 40, from: 40 },
		{ name: "its foot stays as it shrinks", rose: -40, grew: -40, from: -40 },
		{ name: "its top stays", rose: 0, grew: 40, from: 0 },
		{ name: "pushed up in part, to fit the window", rose: 15, grew: 40, from: 15 },
		{ name: "what it stands by moved down as it grew", rose: -200, grew: 40, from: 0 },
		{ name: "what it stands by moved up as it grew", rose: 200, grew: 40, from: 40 },
	])("$name", ({ rose, grew, from }) => {
		expect(startOfGlide(rose, grew)).toBe(from);
	});
});
