import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { matchScore, offeredOn, type PaletteItem, rankMatches } from "#/lib/command-palette.ts";

const item = (label: string, detail = ""): PaletteItem<null> => ({
	id: label,
	label,
	detail,
	value: null,
});

describe("matchScore", () => {
	it.each<[string, string, string, number]>([
		["the whole name", "house", "House", 5],
		["the start of the name", "hou", "House music", 4],
		["the start of a later word", "mus", "House music", 3],
		["a word after a slash", "deep", "Genre/Deep House", 3],
		["the middle of a word", "ouse", "House", 2],
		["only the second line", "atlas", "Vacancy", 1],
		["nothing", "techno", "House", 0],
		["an empty search", "", "House", 1],
	])("scores a match on %s", (_, query, label, expected) => {
		expect(matchScore(item(label, "Atlas Motel"), query)).toBe(expected);
	});
});

describe("rankMatches", () => {
	it("puts a tag named just as typed over names that go on after it", () => {
		const tag = (name: string, leaf: string) => ({ ...item(name, "Tag"), leaf });
		const items = [
			item("House + Peak + Dark", "Smart playlist"),
			tag("Genre/Deep House", "Deep House"),
			tag("Genre/House", "House"),
			item("House bits", "Playlist"),
		];
		expect(rankMatches(items, "house", 5).map((i) => i.label)[0]).toBe("Genre/House");
	});

	const items = [item("Deep House"), item("House"), item("Housework"), item("Techno")];

	it("puts the closest matches first and drops the rest", () => {
		expect(rankMatches(items, " House ", 10).map((i) => i.label)).toEqual([
			"House",
			"Housework",
			"Deep House",
		]);
	});

	it("keeps at most the limit", () => {
		expect(rankMatches(items, "house", 2)).toHaveLength(2);
	});
});

describe("offeredOn", () => {
	const ROUTES = fileURLToPath(new URL("../routes/", import.meta.url));
	const PALETTE = readFileSync(
		fileURLToPath(new URL("../components/command-palette.tsx", import.meta.url)),
		"utf8",
	);
	/** The route file of a page the palette names, `page:/files` or `page:/`. */
	const routeOf = (id: string) => {
		const name = id.slice("page:/".length) || "index";
		return readdirSync(ROUTES).find(
			(file) => file === `${name}.tsx` || file === `${name}.index.tsx`,
		);
	};
	const pages = [...PALETTE.matchAll(/id: "(page:[^"]*)"/g)].map(([, id]) => id ?? "");

	it("finds the pages the palette names", () => {
		expect(pages.length).toBeGreaterThan(5);
		expect(pages.map(routeOf)).not.toContain(undefined);
	});

	it.each(["perform", "changes", "history", "deleted"])("names the %s page", (page) => {
		expect(pages).toContain(`page:/${page}`);
	});

	it.each(pages)("offers %s to a phone only where the phone has it", (id) => {
		const file = readFileSync(`${ROUTES}${routeOf(id)}`, "utf8");
		expect(offeredOn(id, "streamed", true)).toBe(!file.includes("<ComputerOnly"));
		expect(offeredOn(id, "folder", true)).toBe(true);
	});

	it.each([
		["action:rescan", false],
		["action:add-backup", false],
		["action:analyse", true],
	])("offers %s to a phone: %s", (id, offered) => {
		expect(offeredOn(id, "streamed", true)).toBe(offered);
	});

	it.each([
		["page:/changes", false],
		["page:/deleted", false],
		["page:/history", true],
	])("offers %s outside a shared library: %s", (id, offered) => {
		expect(offeredOn(id, "folder", false)).toBe(offered);
	});
});
