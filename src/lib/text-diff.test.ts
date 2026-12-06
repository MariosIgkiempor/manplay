import { describe, expect, it } from "vitest";
import { diffText, trimmed } from "#/lib/text-diff.ts";

describe("diffText", () => {
	it.each([
		[
			"a word put in front",
			"House",
			"Deep House",
			{ before: "", removed: "", added: "Deep ", after: "House" },
		],
		[
			"words taken off the end",
			"Midnight Hours (Remix) (Original Mix)",
			"Midnight Hours (Remix)",
			{ before: "Midnight Hours (Remix)", removed: " (Original Mix)", added: "", after: "" },
		],
		[
			"a word swapped in the middle",
			"Live at Fabric London",
			"Live at Berghain London",
			{ before: "Live at ", removed: "Fabric", added: "Berghain", after: " London" },
		],
		["a whole value", "62", "124", { before: "", removed: "62", added: "124", after: "" }],
	])("compares %s", (_name, from, to, expected) => {
		expect(diffText(from, to)).toEqual(expected);
	});
});

describe("trimmed", () => {
	it.each([
		["Deep ", ["", "Deep", " "]],
		[" (Original Mix)", [" ", "(Original Mix)", ""]],
		["word", ["", "word", ""]],
		["  ", ["  ", "", ""]],
	])("splits %j", (text, expected) => {
		expect(trimmed(text)).toEqual(expected);
	});
});
