import { describe, expect, it } from "vitest";
import { shiftDown } from "#/lib/use-foot-glide.ts";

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
