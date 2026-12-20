import { afterEach, describe, expect, it } from "vitest";
import {
	choiceIn,
	chooseSongs,
	startChoosing,
	stopChoosing,
	toggleChosen,
} from "#/lib/choosing-songs.ts";

const chosenIn = (tab: "library" | "tags") => [...(choiceIn(tab)?.chosen ?? [])];

afterEach(() => {
	stopChoosing("library");
	stopChoosing("tags");
});

describe("choosing songs on the phone", () => {
	it("picks and lets go of a song, keeping the order they were picked in", () => {
		startChoosing("library");
		for (const song of [3, 1, 2, 1]) {
			toggleChosen("library", song);
		}
		expect(chosenIn("library")).toEqual([3, 2]);
	});

	it("keeps each tab's songs apart", () => {
		startChoosing("library", { songs: [1] });
		startChoosing("tags", { songs: [2] });
		stopChoosing("tags");
		expect(chosenIn("library")).toEqual([1]);
		expect(choiceIn("tags")).toBeNull();
	});

	it("adds a list's songs to those chosen in another", () => {
		startChoosing("library", { songs: [1, 2] });
		chooseSongs("library", [2, 3]);
		expect(chosenIn("library")).toEqual([1, 2, 3]);
	});

	it("keeps the songs chosen already when a playlist asks for some", () => {
		startChoosing("library", { songs: [1, 2] });
		startChoosing("library", { into: 7 });
		chooseSongs("library", [3]);
		toggleChosen("library", 1);
		expect(choiceIn("library")).toEqual({ chosen: new Set([2, 3]), into: 7 });
	});
});
