import { describe, expect, it } from "vitest";
import {
	type CardLayer,
	drawnAs,
	drawnThrough,
	placeInLayer,
	placeInWindow,
	type ScreenBox,
	windowCentre,
} from "#/lib/grow-card.ts";

const LAYER: ScreenBox = { left: 100, top: 50, width: 1000, height: 800 };
const originAt = (left: number, top = 250): ScreenBox => ({ left, top, width: 180, height: 180 });

describe("placeInLayer", () => {
	const SIZE = { width: 600, height: 400 };
	const layerAt = (scrolled: number, openedAt = scrolled): CardLayer => ({
		box: LAYER,
		scroll: { left: 0, top: scrolled },
		openedAt,
	});

	it.each([
		["an origin in the middle: just outside the origin's corner", 400, 284],
		["the first tile: held inside the layer's left edge", 100, 8],
		["the last tile: moved left to stay inside", 920, 1000 - 8 - 600],
	])("%s", (_, originLeft, left) => {
		expect(placeInLayer(originAt(originLeft), layerAt(0), SIZE)).toEqual({
			left,
			top: 184,
			width: 600,
		});
	});

	it("is no wider than the layer", () => {
		const narrow: CardLayer = { ...layerAt(0), box: { ...LAYER, width: 400 } };
		expect(placeInLayer(originAt(100), narrow, SIZE)).toEqual({ left: 8, top: 184, width: 384 });
	});

	it("counts how far the layer is scrolled", () => {
		expect(placeInLayer(originAt(400), layerAt(1200), SIZE).top).toBe(1384);
	});

	it("reaches as far as it is told, so a picture inside the card lines up with the origin", () => {
		const place = placeInLayer(originAt(400), layerAt(0), SIZE, { x: 25, y: 60 });
		expect(place).toEqual({ left: 275, top: 140, width: 600 });
	});

	it.each([
		{ name: "starts no higher than what shows", top: 20, height: 400, at: 1208 },
		{ name: "is raised to show its foot", top: 700, height: 400, at: 1200 + 800 - 8 - 400 },
		{ name: "taller than what shows, starts at its top", top: 700, height: 900, at: 1208 },
	])("$name", ({ top, height, at }) => {
		expect(placeInLayer(originAt(400, top), layerAt(1200), { width: 600, height }).top).toBe(at);
	});

	it("stays where it is as the layer scrolls on", () => {
		const before = placeInLayer(originAt(400, 700), layerAt(0), SIZE);
		const after = placeInLayer(originAt(400, 700 - 300), layerAt(300, 0), SIZE);
		expect(after).toEqual(before);
	});
});

describe("placeInWindow", () => {
	const WINDOW = { width: 1280, height: 820 };
	it.each([
		["an origin with room around it", { left: 300, top: 200 }, { left: 284, top: 184 }],
		[
			"an origin at the bottom (the player): raised to fit",
			{ left: 20, top: 760 },
			{ left: 8, top: 412 },
		],
		["an origin at the right edge: moved left", { left: 1200, top: 100 }, { left: 672, top: 84 }],
	])("%s", (_, at, place) => {
		const origin = { ...at, width: 40, height: 40 };
		expect(placeInWindow(origin, WINDOW, 600, 400)).toEqual({ ...place, width: 600 });
	});

	it("a card taller than the window starts at its top", () => {
		const origin = { left: 300, top: 400, width: 40, height: 40 };
		expect(placeInWindow(origin, WINDOW, 600, 2000).top).toBe(8);
	});
});

describe("windowCentre", () => {
	it("is a small box centred across the window", () => {
		const box = windowCentre({ width: 1000, height: 900 });
		expect(box.left + box.width / 2).toBe(500);
	});
});

describe("drawnAs", () => {
	const card: ScreenBox = { left: 100, top: 100, width: 600, height: 400 };
	it.each([
		["itself", card, "translate(0px, 0px) scale(1, 1)"],
		[
			"a smaller box elsewhere",
			{ left: 160, top: 80, width: 150, height: 100 },
			"translate(60px, -20px) scale(0.25, 0.25)",
		],
	])("draws a box as %s", (_, as, transform) => {
		expect(drawnAs(card, as)).toBe(transform);
	});

	it("does not scale a box with no size", () => {
		expect(drawnAs({ left: 0, top: 0, width: 0, height: 0 }, card)).toBe(
			"translate(100px, 100px) scale(1, 1)",
		);
	});
});

describe("drawnThrough", () => {
	const card: ScreenBox = { left: 100, top: 100, width: 600, height: 400 };
	it.each([
		{ name: "at rest", transform: "none", drawn: card },
		{
			name: "part way out of its button",
			transform: "matrix(0.25, 0, 0, 0.5, 60, -20)",
			drawn: { left: 160, top: 80, width: 150, height: 200 },
		},
	])("reads where a box is $name", ({ transform, drawn }) => {
		expect(drawnThrough(card, transform)).toEqual(drawn);
	});
});
