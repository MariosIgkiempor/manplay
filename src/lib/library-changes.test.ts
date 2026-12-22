import { describe, expect, it } from "vitest";
import type { LibraryChange } from "#/lib/api.ts";
import { changedBy, changeFacts, changeOp, changeTitle } from "#/lib/library-changes.ts";
import type { Op } from "#/lib/ops.ts";

const PLAIN: LibraryChange = {
	kind: "playlist",
	name: "Warmup",
	standing: "existing",
	renamedFrom: null,
	mergedInto: null,
	rulesChanged: false,
	iconChanged: false,
	oneOfChanged: false,
	exportNameChanged: false,
	namingChanged: false,
	moved: false,
	groupByChanged: false,
	songsAdded: 0,
	songsRemoved: 0,
	songsMoved: 0,
	count: 0,
};

describe("changeFacts", () => {
	it.each<[string, Partial<LibraryChange>, string[]]>([
		["a new list with songs", { standing: "created", songsAdded: 3 }, ["New", "3 songs added"]],
		["one song each way", { songsAdded: 1, songsRemoved: 1 }, ["1 song added", "1 song removed"]],
		["a reorder", { songsMoved: 2 }, ["2 songs moved"]],
		["a rename", { renamedFrom: "Opening" }, ["Renamed from Opening"]],
		["a merge", { kind: "tag", mergedInto: "House" }, ["Merged into House"]],
		["a delete", { standing: "deleted" }, ["Deleted"]],
		["a restore", { standing: "restored", songsAdded: 4 }, ["Restored", "4 songs added"]],
		["new rules", { kind: "smart_playlist", rulesChanged: true }, ["Rules changed"]],
		["a list put in a folder", { kind: "smart_playlist", moved: true }, ["Moved"]],
		[
			"a folder grouped by other tags",
			{ kind: "smart_folder", groupByChanged: true },
			["Group by changed"],
		],
		["analysis", { kind: "analysis", name: "", count: 1200 }, ["1,200 songs"]],
		["cues", { kind: "cues", name: "", count: 2 }, ["2 songs"]],
		["one value", { kind: "tag_custom", name: "", count: 1 }, ["1 value"]],
		["retagged songs", { kind: "song_tags", name: "", count: 2 }, ["2 songs"]],
		["songs with another cover", { kind: "covers", name: "", count: 1 }, ["1 song"]],
		["songs moved", { kind: "songs_moved", name: "", count: 4 }, ["4 songs"]],
		["songs added", { kind: "songs_added", name: "", count: 1 }, ["1 song"]],
		[
			"a library setting",
			{ kind: "library_setting", name: "Key notation" },
			["Changed for everyone"],
		],
		["ignored paths", { kind: "ignored_paths", name: "", count: 2 }, ["2 paths"]],
		["nothing worth a fact", {}, []],
	])("%s", (_name, change, facts) => {
		expect(changeFacts({ ...PLAIN, ...change })).toEqual(facts);
	});
});

describe("changeOp", () => {
	it.each<[string, Partial<LibraryChange>, Op]>([
		["a new list", { standing: "created", songsAdded: 3 }, "add"],
		["a restore", { standing: "restored" }, "add"],
		["a delete", { standing: "deleted" }, "remove"],
		["songs added", { kind: "songs_added", name: "" }, "add"],
		["songs moved", { kind: "songs_moved", name: "" }, "move"],
		["a rename", { renamedFrom: "Opening" }, "change"],
		["analysis", { kind: "analysis", name: "", count: 3 }, "change"],
	])("%s", (_name, change, op) => {
		expect(changeOp({ ...PLAIN, ...change })).toBe(op);
	});
});

describe("changeTitle", () => {
	it.each<[Partial<LibraryChange>, string]>([
		[{ name: "Warmup" }, "Warmup"],
		[{ name: "" }, "Unnamed"],
		[{ kind: "analysis", name: "" }, "BPM, key and beat grids"],
		[{ kind: "cues", name: "" }, "Hot cues and start cues"],
		[{ kind: "tag_custom", name: "" }, "Tag Database values"],
		[{ kind: "song_tags", name: "" }, "Tags in the songs' files"],
		[{ kind: "covers", name: "" }, "Covers"],
		[{ kind: "songs_moved", name: "" }, "Songs moved or renamed"],
		[{ kind: "songs_added", name: "" }, "Songs added"],
		[{ kind: "library_setting", name: "Key notation" }, "Key notation"],
		[{ kind: "ignored_paths", name: "" }, "Files ignored on the Remote Library"],
	])("%o", (change, title) => {
		expect(changeTitle({ ...PLAIN, ...change })).toBe(title);
	});
});

describe("changedBy", () => {
	it.each<[string[], string]>([
		[[], "Another device"],
		[["studio-mac"], "studio-mac"],
		[["booth", "studio-mac"], "booth and studio-mac"],
		[["a", "b", "c"], "3 devices"],
	])("%j", (by, text) => {
		expect(changedBy(by)).toBe(text);
	});
});
