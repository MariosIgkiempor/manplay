import { describe, expect, it } from "vitest";
import { burstOffsets, type Offset } from "#/lib/celebrate-motion.ts";

describe("burstOffsets", () => {
	it.each<[string, number, number, number, Offset[]]>([
		["none", 0, 10, 0, []],
		["one, straight up", 1, 10, 0, [{ x: 0, y: -10 }]],
		["one, turned a quarter", 1, 10, 0.25, [{ x: 10, y: 0 }]],
		[
			"four, a quarter turn apart",
			4,
			10,
			0,
			[
				{ x: 0, y: -10 },
				{ x: 10, y: 0 },
				{ x: 0, y: 10 },
				{ x: -10, y: 0 },
			],
		],
	])("%s", (_, count, radius, turn, expected) => {
		const offsets = burstOffsets(count, radius, turn);
		expect(offsets).toHaveLength(expected.length);
		offsets.forEach((offset, index) => {
			expect(offset.x).toBeCloseTo(expected[index]?.x ?? Number.NaN);
			expect(offset.y).toBeCloseTo(expected[index]?.y ?? Number.NaN);
		});
	});
});
