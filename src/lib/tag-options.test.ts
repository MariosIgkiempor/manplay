import { describe, expect, it } from "vitest";
import type { Tag } from "#/lib/api.ts";
import { bestMatch, newTagOption, tagRows } from "#/lib/tag-options.ts";

const tag = (name: string, id: number, trackCount = 1): Tag => ({
	id,
	name,
	trackCount,
	scope: "shared",
	hidden: false,
	held: false,
	exportName: null,
	icon: null,
	oneOf: false,
});
const TAGS = ["Genre", "Genre/Deep House", "Genre/House", "Genre/House/Acid", "Mood/Calm"].map(
	(name, id) => tag(name, id),
);

/** Each row by depth and name; in brackets, one only there for what is under it. */
const drawn = (query: string, offered: (name: string) => boolean = () => true) =>
	tagRows(TAGS, query, (node) => offered(node.name)).map(
		({ node, depth, pickable }) => `${depth}:${pickable ? node.label : `(${node.label})`}`,
	);

describe("tagRows", () => {
	it.each([
		["", ["0:Genre", "1:Deep House", "1:House", "2:Acid", "0:Mood", "1:Calm"]],
		["ACID", ["0:(Genre)", "1:(House)", "2:Acid"]],
		["genre/house", ["0:(Genre)", "1:House", "2:Acid"]],
		["mood", ["0:Mood", "1:Calm"]],
		["nothing", []],
	])("finds %j", (query, expected) => {
		expect(drawn(query)).toEqual(expected);
	});

	it("keeps a level that is not offered only above one that is", () => {
		expect(drawn("", (name) => name === "Genre/House/Acid")).toEqual([
			"0:(Genre)",
			"1:(House)",
			"2:Acid",
		]);
	});
});

describe("bestMatch", () => {
	it.each([
		["", "Genre"],
		["genre/house", "Genre/House"],
		["house", "Genre/House"],
		["dee", "Genre/Deep House"],
		["ous", "Genre/Deep House"],
		["mood", "Mood"],
		["nothing", "nothing"],
	])("starts %j on %s", (query, expected) => {
		const options = [...tagRows(TAGS, query, () => true), ...newTagOption(TAGS, query)];
		const best = options[bestMatch(options, query)];
		expect(best?.kind === "level" ? best.node.name : best?.name).toBe(expected);
	});

	it("is -1 with nothing to pick", () => {
		expect(bestMatch([], "x")).toBe(-1);
	});
});

describe("newTagOption", () => {
	it.each([
		["", []],
		["genre", []],
		["Mood", []],
		[" Genre/Dub ", ["Genre/Dub"]],
	])("offers to make %j: %j", (query, expected) => {
		expect(newTagOption(TAGS, query).map((option) => option.name)).toEqual(expected);
	});
});
