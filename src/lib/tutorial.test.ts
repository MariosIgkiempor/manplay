import { describe, expect, it } from "vitest";
import {
	type LaunchBuild,
	type LibraryFacts,
	NO_PROGRESS,
	newlyDone,
	opensOnLaunch,
	parseTutorialProgress,
	type TutorialProgress,
} from "#/lib/tutorial.ts";

const EMPTY: LibraryFacts = {
	libraryFolderChosen: false,
	songs: 0,
	analysedSongs: 0,
	songsWithEditedGrid: 0,
	songsWithCues: 0,
	songsWithoutAlbum: 0,
	songTags: 0,
	duplicateCopies: 0,
	tags: 0,
	tagsWithSongs: 0,
	tagsWithIcon: 0,
	playlists: 0,
	playlistsWithSongs: 0,
	smartPlaylists: 0,
	smartPlaylistsWithRules: 0,
	smartPlaylistsFromTemplate: 0,
	groupByFolders: 0,
	finishedSyncRuns: 0,
	inRemoteLibrary: false,
	usbDrives: 0,
	usbDrivesExported: 0,
};

describe("opensOnLaunch", () => {
	it.each<[string, LibraryFacts, TutorialProgress, LaunchBuild, boolean]>([
		["empty library", EMPTY, NO_PROGRESS, "app", true],
		["songs already there", { ...EMPTY, songs: 10 }, NO_PROGRESS, "app", false],
		["hidden", EMPTY, { ...NO_PROGRESS, dismissed: true }, "app", false],
		["the demo, songs already there", { ...EMPTY, songs: 10 }, NO_PROGRESS, "demo", true],
		[
			"the demo, hidden",
			{ ...EMPTY, songs: 10 },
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

describe("newlyDone", () => {
	it.each<[string, Partial<TutorialProgress>, string[]]>([
		["nothing done", {}, []],
		["all seen", { done: ["home"], seen: ["home"] }, []],
		["one new", { done: ["home", "import"], seen: ["home"] }, ["import"]],
		[
			"in chapter order, not finishing order",
			{ done: ["import", "home"], seen: [] },
			["home", "import"],
		],
	])("%s", (_, progress, expected) => {
		expect(newlyDone({ ...NO_PROGRESS, ...progress })).toEqual(expected);
	});
});
