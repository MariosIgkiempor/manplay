import { describe, expect, it } from "vitest";
import type { DrawnBox, LaidOutSize } from "#/lib/drawn-scale.ts";
import { type LightShift, shiftOnto } from "#/lib/pill-glide.ts";

const box = (left: number, width: number, top = 0, height = 24): DrawnBox => ({
	left,
	top,
	width,
	height,
});

const CASES: {
	name: string;
	from: DrawnBox;
	to: DrawnBox;
	size: LaidOutSize;
	shift: LightShift;
}[] = [
	{
		name: "sides of one width",
		from: box(10, 80),
		to: box(90, 80),
		size: { width: 80, height: 24 },
		shift: { x: -80, y: 0, scaleX: 1, scaleY: 1 },
	},
	{
		name: "a narrower side to a wider one",
		from: box(100, 40),
		to: box(20, 80),
		size: { width: 80, height: 24 },
		shift: { x: 80, y: 0, scaleX: 0.5, scaleY: 1 },
	},
	{
		name: "in a card drawn at half its size",
		from: box(10, 40, 0, 12),
		to: box(50, 40, 0, 12),
		size: { width: 80, height: 24 },
		shift: { x: -80, y: 0, scaleX: 1, scaleY: 1 },
	},
	{
		name: "a side with no box",
		from: box(10, 40),
		to: box(0, 0, 0, 0),
		size: { width: 0, height: 0 },
		shift: { x: 10, y: 0, scaleX: 1, scaleY: 1 },
	},
];

describe("shiftOnto", () => {
	it.each(CASES)("$name", ({ from, to, size, shift }) => {
		expect(shiftOnto(from, to, size)).toEqual(shift);
	});
});
