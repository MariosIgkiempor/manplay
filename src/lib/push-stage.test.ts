import { describe, expect, it } from "vitest";
import { poseAt, shareOf } from "#/lib/push-stage.ts";

describe("poseAt", () => {
	it.each([
		{ name: "covering", share: 0, over: "0% 0", under: "-30% 0", shade: 0.2 },
		{ name: "halfway out", share: 0.5, over: "50% 0", under: "-15% 0", shade: 0.1 },
	])("$name", ({ share, over, under, shade }) => {
		expect(poseAt(share)).toEqual({ over, under, shade });
	});

	it("leaves the screen under in its place and clear once the top one is out", () => {
		const { over, under, shade } = poseAt(1);
		expect(over).toBe("100% 0");
		expect(Number.parseFloat(under)).toBeCloseTo(0);
		expect(shade).toBe(0);
	});
});

describe("shareOf", () => {
	it.each([
		{ by: 0, width: 390, share: 0 },
		{ by: 195, width: 390, share: 0.5 },
		{ by: 800, width: 390, share: 1 },
		{ by: -40, width: 390, share: 0 },
		{ by: 40, width: 0, share: 0 },
	])("$by of $width pixels is $share", ({ by, width, share }) => {
		expect(shareOf(by, width)).toBe(share);
	});
});
