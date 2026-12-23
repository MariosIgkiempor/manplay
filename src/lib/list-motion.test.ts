import { describe, expect, it } from "vitest";
import {
	diffPlacements,
	inView,
	type Offset,
	type Placement,
	parseTranslate,
	shrinksAbout,
	slideStarts,
} from "#/lib/list-motion.ts";

const row = (top: number, left = 0): Placement => ({ left, top, width: 200, height: 32 });
const rows = (entries: [string, number][]) =>
	new Map(entries.map(([key, top]) => [key, row(top)] as const));

describe("diffPlacements", () => {
	it.each([
		{
			name: "a row removed from the middle: the ones below move up",
			before: rows([
				["a", 0],
				["b", 34],
				["c", 68],
			]),
			after: rows([
				["a", 0],
				["c", 34],
			]),
			moved: [["c", { x: 0, y: 34 }]],
			entered: [],
			left: ["b"],
		},
		{
			name: "a row added at the top: the others move down",
			before: rows([
				["a", 0],
				["b", 34],
			]),
			after: rows([
				["n", 0],
				["a", 34],
				["b", 68],
			]),
			moved: [
				["a", { x: 0, y: -34 }],
				["b", { x: 0, y: -34 }],
			],
			entered: ["n"],
			left: [],
		},
		{
			name: "two rows swapped",
			before: rows([
				["a", 0],
				["b", 34],
			]),
			after: rows([
				["b", 0],
				["a", 34],
			]),
			moved: [
				["b", { x: 0, y: 34 }],
				["a", { x: 0, y: -34 }],
			],
			entered: [],
			left: [],
		},
		{
			name: "a shift under half a pixel is rounding, not a move",
			before: rows([["a", 10]]),
			after: rows([["a", 10.3]]),
			moved: [],
			entered: [],
			left: [],
		},
		{
			name: "nothing changed",
			before: rows([["a", 0]]),
			after: rows([["a", 0]]),
			moved: [],
			entered: [],
			left: [],
		},
	])("$name", ({ before, after, moved, entered, left }) => {
		const change = diffPlacements(before, after);
		expect(change.moved.map(({ item, by }) => [item, by])).toEqual(moved);
		expect(change.entered).toEqual(entered);
		expect(change.left).toEqual(left);
	});

	it("counts a sideways move", () => {
		const change = diffPlacements(new Map([["a", row(0, 40)]]), new Map([["a", row(0, 0)]]));
		expect(change.moved).toEqual([{ item: "a", by: { x: 40, y: 0 } }]);
	});
});

describe("parseTranslate", () => {
	it.each([
		{ value: "none", offset: { x: 0, y: 0 } },
		{ value: "12px", offset: { x: 12, y: 0 } },
		{ value: "12px -3.5px", offset: { x: 12, y: -3.5 } },
		{ value: "0px 8px 0px", offset: { x: 0, y: 8 } },
		{ value: " 1px  2px ", offset: { x: 1, y: 2 } },
		{ value: "nonsense", offset: { x: 0, y: 0 } },
	])("reads “$value”", ({ value, offset }) => {
		expect(parseTranslate(value)).toEqual(offset);
	});
});

describe("inView", () => {
	const view = { top: 100, bottom: 500 };
	it.each([
		{ name: "inside", top: 200, shown: true },
		{ name: "poking in from above", top: 80, shown: true },
		{ name: "poking in from below", top: 490, shown: true },
		{ name: "just above", top: 68, shown: false },
		{ name: "just below", top: 500, shown: false },
	])("a row $name", ({ top, shown }) => {
		expect(inView(row(top), view)).toBe(shown);
	});
});

describe("slideStarts", () => {
	const zero: Offset = { x: 0, y: 0 };
	const none = () => null;

	it("starts a moved row where it was", () => {
		const starts = slideStarts(["a", "b"], none, new Map([["b", { x: 0, y: 34 }]]), new Map());
		expect([...starts]).toEqual([["b", { x: 0, y: 34 }]]);
	});

	it("starts a row moved again mid-slide from where it is drawn", () => {
		// Laid out 34px lower than before, and still drawn 10px above that old place.
		const starts = slideStarts(
			["a"],
			none,
			new Map([["a", { x: 0, y: -34 }]]),
			new Map([["a", { x: 0, y: -10 }]]),
		);
		expect(starts.get("a")).toEqual({ x: 0, y: -44 });
	});

	it("leaves a row still when it is where it is drawn", () => {
		const starts = slideStarts(
			["a"],
			none,
			new Map([["a", { x: 0, y: 20 }]]),
			new Map([["a", { x: 0, y: -20 }]]),
		);
		expect(starts.size).toBe(0);
	});

	it("lets a group carry its rows, so a row inside only slides by what is left", () => {
		// A tag (group "g") moves up 34px with its subtag "s"; the subtag also moved 14px within it.
		const groups = new Map([["s", "g"]]);
		const starts = slideStarts(
			["g", "s", "t"],
			(item) => groups.get(item) ?? null,
			new Map([
				["g", { x: 0, y: 34 }],
				["s", { x: 0, y: 48 }],
				["t", { x: 0, y: 34 }],
			]),
			new Map([["g", zero]]),
		);
		expect([...starts]).toEqual([
			["g", { x: 0, y: 34 }],
			["s", { x: 0, y: 14 }],
			["t", { x: 0, y: 34 }],
		]);
	});

	it("gives a row in a still group its whole move", () => {
		const groups = new Map([["s", "g"]]);
		const starts = slideStarts(
			["g", "s"],
			(item) => groups.get(item) ?? null,
			new Map([["s", { x: 0, y: 34 }]]),
			new Map(),
		);
		expect([...starts]).toEqual([["s", { x: 0, y: 34 }]]);
	});

	it("gives the rows of a group that does not slide (off screen) their whole move", () => {
		const groups = new Map([["s", "g"]]);
		const starts = slideStarts(
			["g", "s"],
			(item) => groups.get(item) ?? null,
			new Map([
				["g", { x: 0, y: 34 }],
				["s", { x: 0, y: 48 }],
			]),
			new Map(),
			(item) => item !== "g",
		);
		expect([...starts]).toEqual([["s", { x: 0, y: 48 }]]);
	});

	it("asks whether to slide with the whole distance, groups included", () => {
		const asked: [string, Offset][] = [];
		const groups = new Map([["s", "g"]]);
		slideStarts(
			["g", "s"],
			(item) => groups.get(item) ?? null,
			new Map([
				["g", { x: 0, y: 34 }],
				["s", { x: 0, y: 48 }],
			]),
			new Map(),
			(item, whole) => {
				asked.push([item, whole]);
				return true;
			},
		);
		expect(asked).toEqual([
			["g", { x: 0, y: 34 }],
			["s", { x: 0, y: 48 }],
		]);
	});
});

describe("shrinksAbout", () => {
	const view = { top: 100, bottom: 500 };
	it.each([
		{ name: "one wholly on screen, about its middle", top: 200, height: 40, origin: "50% 20px" },
		{
			name: "one far taller than the screen, about what shows",
			top: 0,
			height: 4000,
			origin: "50% 300px",
		},
		{
			name: "one cut off at the bottom, about what shows",
			top: 400,
			height: 600,
			origin: "50% 50px",
		},
	])("$name", ({ top, height, origin }) => {
		expect(shrinksAbout({ left: 0, top, width: 10, height }, view)).toBe(origin);
	});
});
