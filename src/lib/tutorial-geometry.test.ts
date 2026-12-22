import { describe, expect, it } from "vitest";
import {
	type Box,
	type CardPlace,
	grownAround,
	holeAround,
	moved,
	offsetFrom,
	onScreen,
	placeCard,
} from "#/lib/tutorial-geometry.ts";

const VIEWPORT: Box = { x: 0, y: 0, width: 1000, height: 800 };
/** The same window with a clock at its top and tabs at its foot. */
const BETWEEN_BARS: Box = { x: 0, y: 60, width: 1000, height: 660 };
const CARD = { width: 320, height: 120 };
const box = (x: number, y: number, width = 100, height = 30): Box => ({ x, y, width, height });

describe("placeCard", () => {
	it.each<[string, Box | null, CardPlace]>([
		["below a control near the top", box(450, 100), { x: 340, y: 142, side: "below" }],
		["above a control near the bottom", box(450, 700), { x: 340, y: 568, side: "above" }],
		["kept off the left edge", box(0, 100), { x: 16, y: 142, side: "below" }],
		["kept off the right edge", box(950, 100), { x: 664, y: 142, side: "below" }],
		["no control: the window's lower middle", null, { x: 340, y: 468, side: "middle" }],
		["a tall control: beside it", box(450, 50, 100, 700), { x: 562, y: 340, side: "right" }],
		[
			"a tall control by the right edge: on its left",
			box(880, 50, 100, 700),
			{ x: 548, y: 340, side: "left" },
		],
		[
			"a control as wide as the window: against the bottom",
			box(0, 50, 1000, 700),
			{ x: 340, y: 664, side: "below" },
		],
	])("%s", (_, hole, expected) => {
		expect(placeCard(hole, CARD, VIEWPORT)).toEqual(expected);
	});

	it.each<[string, Box, CardPlace]>([
		["under a control by the bar at the top", box(450, 70), { x: 340, y: 112, side: "below" }],
		["over a control it has no room under", box(450, 600), { x: 340, y: 468, side: "above" }],
		["against the foot's bar", box(0, 70, 1000, 640), { x: 340, y: 584, side: "below" }],
	])("between bars, %s", (_, hole, expected) => {
		expect(placeCard(hole, CARD, BETWEEN_BARS)).toEqual(expected);
	});
});

describe("placeCard keeping an area clear", () => {
	it.each<[string, Box, Box | null, CardPlace]>([
		["no area: as without one", box(450, 100), null, { x: 340, y: 142, side: "below" }],
		[
			"the area ends where the card would start",
			box(450, 100),
			box(300, 60, 400, 70),
			{ x: 340, y: 142, side: "below" },
		],
		[
			"the control is deep in the area: below the area",
			box(450, 300),
			box(300, 280, 400, 300),
			{ x: 340, y: 592, side: "below" },
		],
		[
			"a question at the bottom of a dialog: above the question, not on it",
			box(450, 720, 100, 30),
			box(300, 650, 400, 110),
			{ x: 340, y: 518, side: "above" },
		],
		[
			"area fills the height: beside the area, centred on the control",
			box(500, 600, 100, 30),
			box(400, -100, 300, 1000),
			{ x: 68, y: 555, side: "left" },
		],
		[
			"every place covers some: the one covering least",
			box(0, 0, 1000, 800),
			box(0, 0, 1000, 800),
			{ x: 340, y: 664, side: "below" },
		],
	])("%s", (_, hole, keepClear, expected) => {
		expect(placeCard(hole, CARD, VIEWPORT, keepClear)).toEqual(expected);
	});

	it("never covers the area when some place is clear of it", () => {
		const area = box(300, 200, 400, 300);
		for (const x of [0, 200, 450, 800, 900]) {
			for (const y of [210, 300, 440]) {
				const place = placeCard(box(x, y), CARD, VIEWPORT, area);
				const across = place.x < area.x + area.width && place.x + CARD.width > area.x;
				const down = place.y < area.y + area.height && place.y + CARD.height > area.y;
				expect(across && down, `hole at ${x},${y}`).toBe(false);
			}
		}
	});
});

describe("moved", () => {
	it.each<[string, Box | null, Box | null, boolean]>([
		["both gone", null, null, false],
		["appeared", null, box(0, 0), true],
		["went away", box(0, 0), null, true],
		["under half a pixel", box(0, 0), box(0.4, 0.2), false],
		["half a pixel", box(0, 0), box(0.5, 0), true],
		["resized", box(0, 0), box(0, 0, 101), true],
	])("%s", (_, a, b, expected) => {
		expect(moved(a, b)).toBe(expected);
	});
});

describe("holeAround", () => {
	it("leaves room around the control", () => {
		expect(holeAround(box(10, 20))).toEqual({ x: 4, y: 14, width: 112, height: 42 });
	});
});

describe("offsetFrom", () => {
	it.each<[string, Box, Box, string]>([
		["already home", box(10, 20), box(10, 20), "translate(0px, 0px) scale(1, 1)"],
		[
			"left of home, half as wide",
			box(0, 0, 50, 30),
			box(100, 0),
			"translate(-125px, 0px) scale(0.5, 1)",
		],
		[
			"below home, twice as tall",
			box(0, 90, 100, 60),
			box(0, 0),
			"translate(0px, 105px) scale(1, 2)",
		],
	])("%s", (_, drawn, home, expected) => {
		expect(offsetFrom(drawn, home)).toBe(expected);
	});
});

describe("grownAround", () => {
	it.each<[string, Box, Box]>([
		["keeps its middle", box(100, 100, 100, 30), box(85, 95.5, 130, 39)],
		["at the corner", box(0, 0, 10, 10), box(-1.5, -1.5, 13, 13)],
	])("%s", (_, from, expected) => {
		const grown = grownAround(from);
		for (const key of ["x", "y", "width", "height"] as const) {
			expect(grown[key]).toBeCloseTo(expected[key]);
		}
	});
});

describe("onScreen", () => {
	it.each<[string, Box, boolean]>([
		["inside", box(100, 100), true],
		["over the bottom edge, middle still in", box(100, 780), true],
		["below the window, its page sliding in", box(100, 900), false],
		["left of the window", box(-200, 100), false],
		["no size", box(100, 100, 0, 0), false],
	])("%s", (_, control, expected) => {
		expect(onScreen(control, VIEWPORT)).toBe(expected);
	});
});
