import { describe, expect, it } from "vitest";
import { computedKeySchema, type ExportSelection } from "#/lib/api.ts";
import {
	chosenTags,
	EMPTY_SELECTION,
	exportTagReach,
	type SelectionItem,
	selectionIncludes,
	toggleSelection,
	withExportTagReach,
	withExportTags,
} from "#/lib/export-selection.ts";

const HOUSE = computedKeySchema.parse("genres.house");
const DEEP = computedKeySchema.parse("genres.house.deep~");

const chosen: ExportSelection = {
	...EMPTY_SELECTION,
	playlists: [1, 2],
	smart: [7],
	computed: [HOUSE],
	tags: ["Genre › House"],
};

describe("toggleSelection", () => {
	it.each<[string, SelectionItem, Partial<ExportSelection>]>([
		["adds a playlist", { kind: "playlist", id: 3 }, { playlists: [1, 2, 3] }],
		["takes a playlist out", { kind: "playlist", id: 1 }, { playlists: [2] }],
		["adds a smart playlist", { kind: "smart", id: 8 }, { smart: [7, 8] }],
		["takes a smart playlist out", { kind: "smart", id: 7 }, { smart: [] }],
		["adds a computed playlist", { kind: "computed", key: DEEP }, { computed: [HOUSE, DEEP] }],
		["takes a computed playlist out", { kind: "computed", key: HOUSE }, { computed: [] }],
		["adds a tag", { kind: "tag", name: "Mood" }, { tags: ["Genre › House", "Mood"] }],
		["takes a tag out", { kind: "tag", name: "Genre › House" }, { tags: [] }],
	])("%s and leaves the rest", (_, item, changed) => {
		const next = toggleSelection(chosen, item);
		expect(next).toEqual({ ...chosen, ...changed });
		expect(selectionIncludes(next, item)).toBe(!selectionIncludes(chosen, item));
	});

	it.each<[string, SelectionItem]>([
		["a playlist id that is a smart playlist id", { kind: "smart", id: 1 }],
		["a smart playlist id that is a playlist id", { kind: "playlist", id: 7 }],
	])("keeps kinds apart: %s", (_, item) => {
		expect(selectionIncludes(chosen, item)).toBe(false);
	});
});

describe("a tag exported without its subtags", () => {
	const both = { ...EMPTY_SELECTION, tags: ["Genre", "Vocal"] };
	const alone = withExportTagReach(both, "Genre", "tagOnly");

	it.each([
		["chosen alone", alone, "tagOnly"],
		["set back", withExportTagReach(alone, "genre", "withSubtags"), "withSubtags"],
		["no longer chosen", withExportTags(alone, ["Vocal"]), "withSubtags"],
		["unticked", toggleSelection(alone, { kind: "tag", name: "Genre" }), "withSubtags"],
		["still chosen", withExportTags(alone, ["Genre"]), "tagOnly"],
	])("%s", (_, selection, reach) => {
		expect(exportTagReach(selection, "Genre")).toBe(reach);
	});

	it("lists each chosen tag with its reach", () => {
		expect(chosenTags(alone)).toEqual([
			{ name: "Genre", reach: "tagOnly" },
			{ name: "Vocal", reach: "withSubtags" },
		]);
	});
});
