import { describe, expect, it } from "vitest";
import { nextIndex, nextRepeat, type Repeat, type Step } from "#/lib/audio-engine.ts";

describe("nextIndex", () => {
	// The same table as `what_plays_after_a_song` in `player.rs`.
	it.each<[number, number, Repeat, Step, number | null]>([
		[3, 0, "off", "ended", 1],
		[3, 2, "off", "ended", null],
		[3, 2, "off", "pressed", null],
		[3, 2, "all", "ended", 0],
		[3, 2, "all", "pressed", 0],
		[1, 0, "all", "ended", 0],
		[3, 1, "one", "ended", 1],
		[3, 1, "one", "pressed", 2],
		[3, 2, "one", "pressed", null],
		[0, 0, "all", "ended", null],
		[2, 5, "all", "ended", null],
	])("%i songs, at %i, repeat %s, %s: plays %s", (length, index, repeat, step, expected) => {
		expect(nextIndex(length, index, repeat, step)).toBe(expected);
	});
});

describe("nextRepeat", () => {
	it("goes off, all, one and round again", () => {
		expect([nextRepeat("off"), nextRepeat("all"), nextRepeat("one")]).toEqual([
			"all",
			"one",
			"off",
		]);
	});
});
