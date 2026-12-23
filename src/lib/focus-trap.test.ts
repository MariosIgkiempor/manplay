import { describe, expect, it } from "vitest";
import { nextStop } from "#/lib/focus-trap.ts";

describe("nextStop", () => {
	it.each([
		{ name: "on to the next", count: 3, at: 0, back: false, next: 1 },
		{ name: "round to the first", count: 3, at: 2, back: false, next: 0 },
		{ name: "back to the one before", count: 3, at: 2, back: true, next: 1 },
		{ name: "round to the last", count: 3, at: 0, back: true, next: 2 },
		{ name: "in at the first", count: 3, at: -1, back: false, next: 0 },
		{ name: "in at the last", count: 3, at: -1, back: true, next: 2 },
		{ name: "stays on the only one", count: 1, at: 0, back: false, next: 0 },
		{ name: "nowhere to go", count: 0, at: -1, back: false, next: null },
	])("$name", ({ count, at, back, next }) => {
		expect(nextStop(count, at, back)).toBe(next);
	});
});
