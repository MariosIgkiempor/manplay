import { describe, expect, it } from "vitest";
import {
	type Box,
	type EscapeStep,
	escapeStep,
	foldedFrame,
	type SearchFold,
	type SearchTail,
	searchShown,
	searchTail,
} from "#/components/ui/search-field.tsx";

describe("escapeStep", () => {
	it.each<[string, EscapeStep]>([
		["", "leave"],
		["a", "clear"],
		[" ", "clear"],
	])("Escape in a field holding %j: %s", (query, step) => {
		expect(escapeStep(query)).toBe(step);
	});
});

describe("searchShown", () => {
	it.each<[SearchFold, boolean, string, boolean]>([
		["icon", false, "", false],
		["icon", true, "", true],
		["icon", false, "house", true],
		["open", false, "", true],
		["open", true, "house", true],
	])("fold %s, focused %s, query %j: shown %s", (fold, focused, query, shown) => {
		expect(searchShown(fold, focused, query)).toBe(shown);
	});
});

describe("searchTail", () => {
	it.each<[string, number | undefined, SearchTail]>([
		["", undefined, { clear: false, count: false }],
		["", 3, { clear: false, count: false }],
		["a", undefined, { clear: true, count: false }],
		["a", 0, { clear: true, count: true }],
	])("query %j, count %s", (query, count, tail) => {
		expect(searchTail(query, count)).toEqual(tail);
	});
});

describe("foldedFrame", () => {
	it.each<[string, Box, Box, string]>([
		[
			"button at the field's right end",
			{ left: 1088, width: 67 },
			{ left: 899, width: 256 },
			`translateX(0px) scaleX(${67 / 256})`,
		],
		[
			"button left of the field's end",
			{ left: 1000, width: 50 },
			{ left: 900, width: 200 },
			"translateX(-50px) scaleX(0.25)",
		],
		[
			"a field not laid out yet",
			{ left: 10, width: 20 },
			{ left: 0, width: 0 },
			"translateX(30px) scaleX(1)",
		],
	])("%s", (_, folded, field, transform) => {
		expect(foldedFrame(folded, field)).toBe(transform);
	});
});
