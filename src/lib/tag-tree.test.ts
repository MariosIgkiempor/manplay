import { describe, expect, it } from "vitest";
import {
	buildTagTree,
	flattenTagTree,
	hasSubtags,
	type TagReach,
	tagLeaf,
	tagMatches,
	tagWithin,
} from "#/lib/tag-tree.ts";

describe("tagWithin", () => {
	it("matches the tag itself and anything below it", () => {
		expect(tagWithin("Genre/House", "genre")).toBe(true);
		expect(tagWithin("Genre", "Genre")).toBe(true);
		expect(tagWithin("Genres", "Genre")).toBe(false);
		expect(tagWithin("Genre", "Genre/House")).toBe(false);
	});
});

describe("buildTagTree", () => {
	it("nests by path, fills missing parents and keeps the order given", () => {
		const tree = buildTagTree([
			{
				id: 1,
				name: "Mood/Calm",
				trackCount: 1,
				scope: "shared",
				hidden: false,
				held: false,
				exportName: null,
				icon: null,
				oneOf: false,
			},
			{
				id: 2,
				name: "Genre",
				trackCount: 3,
				scope: "shared",
				hidden: false,
				held: false,
				exportName: null,
				icon: null,
				oneOf: false,
			},
			{
				id: 3,
				name: "Genre/House",
				trackCount: 2,
				scope: "shared",
				hidden: false,
				held: false,
				exportName: null,
				icon: null,
				oneOf: false,
			},
			{
				id: 4,
				name: "Genre/Ambient",
				trackCount: 1,
				scope: "shared",
				hidden: false,
				held: false,
				exportName: null,
				icon: null,
				oneOf: false,
			},
		]);
		expect(tree.map((n) => n.name)).toEqual(["Mood", "Genre"]);
		expect(tree[1]?.children.map((n) => n.label)).toEqual(["House", "Ambient"]);
		expect(tree[0]).toMatchObject({ trackCount: 0, children: [{ name: "Mood/Calm" }] });
		expect(tagLeaf("a/b/c")).toBe("c");
	});
});

describe("flattenTagTree", () => {
	it("lists parents before children with their depth", () => {
		const rows = flattenTagTree([
			{
				id: 1,
				name: "b",
				trackCount: 1,
				scope: "shared",
				hidden: false,
				held: false,
				exportName: null,
				icon: null,
				oneOf: false,
			},
			{
				id: 2,
				name: "a/y",
				trackCount: 1,
				scope: "shared",
				hidden: false,
				held: false,
				exportName: null,
				icon: null,
				oneOf: false,
			},
			{
				id: 3,
				name: "a",
				trackCount: 1,
				scope: "shared",
				hidden: false,
				held: false,
				exportName: null,
				icon: null,
				oneOf: false,
			},
			{
				id: 4,
				name: "a/x",
				trackCount: 1,
				scope: "shared",
				hidden: false,
				held: false,
				exportName: null,
				icon: null,
				oneOf: false,
			},
		]);
		expect(rows.map((r) => `${r.depth}:${r.node.name}`)).toEqual(["0:b", "0:a", "1:a/y", "1:a/x"]);
	});
});

describe("tagMatches", () => {
	it.each<[string, string, TagReach, boolean]>([
		["Genre/House", "Genre/House", "tagOnly", true],
		["genre/house", "Genre/House", "tagOnly", true],
		["Genre/House/Deep", "Genre/House", "tagOnly", false],
		["Genre/House/Deep", "Genre/House", "withSubtags", true],
		["Genre/Houses", "Genre/House", "withSubtags", false],
	])("%s against %s (%s) is %s", (tag, wanted, reach, expected) => {
		expect(tagMatches(tag, wanted, reach)).toBe(expected);
	});
});

describe("hasSubtags", () => {
	const tags = [{ name: "Genre" }, { name: "Genre/House" }, { name: "Vocal" }];
	it.each([
		["Genre", true],
		["genre", true],
		["Genre/House", false],
		["Vocal", false],
	])("%s has subtags: %s", (name, expected) => {
		expect(hasSubtags(tags, name)).toBe(expected);
	});
});
