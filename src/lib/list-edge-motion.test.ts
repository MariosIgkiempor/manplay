import { describe, expect, it } from "vitest";
import { type Caps, parseRadius, type Slices, slicesFor } from "#/lib/list-edge-motion.ts";

const roundCaps: Caps = { top: 16, bottom: 16 };

describe("slicesFor", () => {
	it.each<{ name: string; from: number; to: number; caps: Caps; slices: Slices | null }>([
		{
			name: "shrinking: the middle starts stretched and the bottom starts lower",
			from: 232,
			to: 132,
			caps: roundCaps,
			slices: {
				middleTop: 16,
				middleHeight: 100,
				middleScaleFrom: 2,
				bottomTop: 116,
				bottomShiftFrom: 100,
			},
		},
		{
			name: "growing: the middle starts squashed and the bottom starts higher",
			from: 82,
			to: 132,
			caps: roundCaps,
			slices: {
				middleTop: 16,
				middleHeight: 100,
				middleScaleFrom: 0.5,
				bottomTop: 116,
				bottomShiftFrom: -50,
			},
		},
		{
			name: "uneven caps",
			from: 60,
			to: 40,
			caps: { top: 1, bottom: 12 },
			slices: {
				middleTop: 1,
				middleHeight: 27,
				middleScaleFrom: 47 / 27,
				bottomTop: 28,
				bottomShiftFrom: 20,
			},
		},
		{ name: "no change worth showing", from: 132.2, to: 132, caps: roundCaps, slices: null },
		{
			name: "from a height with no room between the caps",
			from: 32,
			to: 132,
			caps: roundCaps,
			slices: null,
		},
		{
			name: "to a height with no room between the caps",
			from: 132,
			to: 20,
			caps: roundCaps,
			slices: null,
		},
	])("$name", ({ from, to, caps, slices }) => {
		expect(slicesFor(from, to, caps)).toEqual(slices);
	});

	it("draws the surface exactly `from` tall at the start and `to` tall at the end", () => {
		const slices = slicesFor(300, 120, roundCaps);
		expect(slices).not.toBeNull();
		if (slices === null) {
			return;
		}
		const startBottom = slices.bottomTop + slices.bottomShiftFrom + roundCaps.bottom;
		const startMiddleEnd = slices.middleTop + slices.middleHeight * slices.middleScaleFrom;
		expect(startBottom).toBe(300);
		expect(startMiddleEnd).toBe(slices.bottomTop + slices.bottomShiftFrom);
		expect(slices.bottomTop + roundCaps.bottom).toBe(120);
	});
});

describe("parseRadius", () => {
	it.each([
		{ value: "16px", radius: 16 },
		{ value: "12px 8px", radius: 12 },
		{ value: "0px", radius: 0 },
		{ value: "", radius: 0 },
	])("$value is $radius", ({ value, radius }) => {
		expect(parseRadius(value)).toBe(radius);
	});
});
