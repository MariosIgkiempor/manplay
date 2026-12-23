import { describe, expect, it } from "vitest";
import { type Holder, placeIn, scaleOf, topAtRest } from "#/lib/drawn-scale.ts";

/** A list 582 by 76 whose corner is at 478, 78, drawn at `scale` about its popup's corner. */
const listAt = (scale: number, scrolled = 0): Holder => ({
	drawn: { left: 1078 - 600 * scale, top: 60 + 18 * scale, width: 582 * scale, height: 76 * scale },
	size: { width: 582, height: 76 },
	inset: { x: 0, y: -scrolled },
});

/** The list's second row, 582 by 34, laid out 42 down. */
const rowIn = (list: Holder, scale: number, scrolled = 0) => ({
	left: list.drawn.left,
	top: list.drawn.top + (42 - scrolled) * scale,
	width: 582 * scale,
	height: 34 * scale,
});

describe("placeIn", () => {
	it.each([
		{ name: "at its own size", scale: 1, scrolled: 0 },
		{ name: "as its popup starts to grow", scale: 0.35, scrolled: 0 },
		{ name: "as its popup overshoots", scale: 1.07, scrolled: 0 },
		{ name: "scrolled, in a growing popup", scale: 0.5, scrolled: 20 },
	])("gives a row the same place $name", ({ scale, scrolled }) => {
		const list = listAt(scale, scrolled);
		const place = placeIn(rowIn(list, scale, scrolled), { width: 582, height: 34 }, list);
		expect(place.left).toBeCloseTo(0);
		expect(place.top).toBeCloseTo(42);
	});

	it("gives a row still growing in its full-size place", () => {
		const list = listAt(1);
		const row = { left: list.drawn.left + 29.1, top: list.drawn.top + 43.7, width: 523.8 };
		const place = placeIn({ ...row, height: 30.6 }, { width: 582, height: 34 }, list);
		expect(place.left).toBeCloseTo(0);
		expect(place.top).toBeCloseTo(42);
	});
});

describe("scaleOf", () => {
	it.each([
		{ name: "shrunk", drawn: 200, laidOut: 400, scale: 0.5 },
		{ name: "a fraction of a pixel off is rounding", drawn: 400.4, laidOut: 400, scale: 1 },
		{ name: "nothing laid out", drawn: 0, laidOut: 0, scale: 1 },
		{ name: "drawn at no size", drawn: 0, laidOut: 400, scale: 1 },
	])("$name", ({ drawn, laidOut, scale }) => {
		expect(scaleOf(drawn, laidOut)).toBe(scale);
	});
});

describe("topAtRest", () => {
	it.each([
		{ name: "from its top edge", originY: 0 },
		{ name: "from its bottom edge", originY: 190 },
	])("says where a list in a popup growing $name will be", ({ originY }) => {
		const rest = 540;
		const scale = 0.35;
		const drawnTop = rest + originY * (1 - scale);
		const popup: Holder = {
			drawn: { left: 172, top: drawnTop, width: 394 * scale, height: 190 * scale },
			size: { width: 394, height: 190 },
			inset: { x: 0, y: 0 },
		};
		expect(topAtRest(drawnTop + 92 * scale, popup, originY)).toBeCloseTo(rest + 92);
	});
});
