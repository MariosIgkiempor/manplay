import { describe, expect, it } from "vitest";
import {
	type Chapter,
	COMPUTER_CHAPTERS,
	countDone,
	type LaunchBuild,
	type LibraryFacts,
	NO_PROGRESS,
	newlyDone,
	opensOnLaunch,
	PHONE_CHAPTERS,
	parseTutorialProgress,
	type TutorialProgress,
} from "#/lib/tutorial.ts";
import { EMPTY_LIBRARY_FACTS } from "#/lib/tutorial-facts-fixture.ts";

describe("opensOnLaunch", () => {
	it.each<[string, LibraryFacts, TutorialProgress, LaunchBuild, boolean]>([
		["empty library", EMPTY_LIBRARY_FACTS, NO_PROGRESS, "app", true],
		["songs already there", { ...EMPTY_LIBRARY_FACTS, songs: 10 }, NO_PROGRESS, "app", false],
		["hidden", EMPTY_LIBRARY_FACTS, { ...NO_PROGRESS, dismissed: true }, "app", false],
		[
			"the demo, songs already there",
			{ ...EMPTY_LIBRARY_FACTS, songs: 10 },
			NO_PROGRESS,
			"demo",
			true,
		],
		[
			"the demo, hidden",
			{ ...EMPTY_LIBRARY_FACTS, songs: 10 },
			{ ...NO_PROGRESS, dismissed: true },
			"demo",
			false,
		],
	])("%s", (_, facts, progress, build, expected) => {
		expect(opensOnLaunch(facts, progress, build)).toBe(expected);
	});
});

describe("parseTutorialProgress", () => {
	it.each<[string, string | null, TutorialProgress]>([
		["nothing stored", null, NO_PROGRESS],
		["not JSON", "{", NO_PROGRESS],
		["wrong shape", '{"dismissed":"yes"}', NO_PROGRESS],
		["missing field", "{}", NO_PROGRESS],
		["hidden", '{"dismissed":true}', { ...NO_PROGRESS, dismissed: true }],
		["an older build's marks are ignored", '{"dismissed":false,"marked":["cleanUp"]}', NO_PROGRESS],
		[
			"chapters done and seen",
			'{"dismissed":false,"done":["home","import"],"seen":["home"]}',
			{ dismissed: false, done: ["home", "import"], seen: ["home"] },
		],
		[
			"a later build's chapter is dropped, the rest kept",
			'{"dismissed":false,"done":["home","mastering"],"seen":[]}',
			{ ...NO_PROGRESS, done: ["home"] },
		],
		["done not a list", '{"dismissed":false,"done":"home"}', NO_PROGRESS],
	])("%s", (_, raw, expected) => {
		expect(parseTutorialProgress(raw)).toEqual(expected);
	});
});

describe("the chapters done, of a device's own", () => {
	it.each<[string, Partial<TutorialProgress>, readonly Chapter[], string[], number]>([
		["nothing done", {}, COMPUTER_CHAPTERS, [], 0],
		["all seen", { done: ["home"], seen: ["home"] }, COMPUTER_CHAPTERS, [], 1],
		["one new", { done: ["home", "import"], seen: ["home"] }, COMPUTER_CHAPTERS, ["import"], 2],
		[
			"in chapter order, not finishing order",
			{ done: ["import", "home"], seen: [] },
			COMPUTER_CHAPTERS,
			["home", "import"],
			2,
		],
		[
			"without another device's",
			{ done: ["home", "share", "listen"], seen: [] },
			PHONE_CHAPTERS,
			["listen", "share"],
			2,
		],
	])("%s", (_, change, chapters, newly, count) => {
		const progress = { ...NO_PROGRESS, ...change };
		expect(newlyDone(progress, chapters)).toEqual(newly);
		expect(countDone(progress, chapters)).toBe(count);
	});
});
