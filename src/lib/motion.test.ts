import { describe, expect, it } from "vitest";
import {
	cappedSpring,
	MORPH_SPRING,
	MOST_TRIP_OVERSHOOT,
	POP_SPRING,
	SHAKE_DISTANCE,
	SHAKE_SPRING,
	type Spring,
	shakeDuration,
	shakeOffsets,
	springAt,
	springCurve,
	springDuration,
} from "#/lib/motion.ts";

const HEAVY: Spring = { stiffness: 100, damping: 40 };

describe("springAt", () => {
	it.each([
		["the pop spring", POP_SPRING],
		["a spring with no bounce", HEAVY],
	])("%s starts at 0 and comes to rest at 1", (_, spring) => {
		expect(springAt(spring, 0)).toBeCloseTo(0, 5);
		expect(springAt(spring, springDuration(spring) / 1000)).toBeCloseTo(1, 2);
	});

	it("the pop spring passes its mark once, by a little", () => {
		const seconds = springDuration(POP_SPRING) / 1000;
		const path = Array.from({ length: 200 }, (_, i) => springAt(POP_SPRING, (seconds * i) / 199));
		const peak = Math.max(...path);
		expect(peak).toBeGreaterThan(1.03);
		expect(peak).toBeLessThan(1.1);
	});

	it("the morph spring gives more than the pop spring, in about the same time", () => {
		const seconds = springDuration(MORPH_SPRING) / 1000;
		const path = Array.from({ length: 200 }, (_, i) => springAt(MORPH_SPRING, (seconds * i) / 199));
		const peak = Math.max(...path);
		expect(peak).toBeGreaterThan(1.12);
		expect(peak).toBeLessThan(1.2);
		expect(Math.abs(springDuration(MORPH_SPRING) - springDuration(POP_SPRING))).toBeLessThan(60);
	});

	it("a spring with no bounce never passes its mark", () => {
		const path = Array.from({ length: 200 }, (_, i) => springAt(HEAVY, i / 50));
		expect(Math.max(...path)).toBeLessThanOrEqual(1);
	});
});

describe("springCurve", () => {
	it("is a linear() curve from 0 to exactly 1", () => {
		const curve = springCurve(POP_SPRING);
		expect(curve).toMatch(/^linear\(0\.0000, .*, 1\.0000\)$/);
	});
});

describe("cappedSpring", () => {
	const peakPast = (spring: Spring, distance: number) => {
		const seconds = springDuration(spring) / 1000;
		const path = Array.from({ length: 400 }, (_, i) => springAt(spring, (seconds * i) / 399));
		return (Math.max(...path) - 1) * distance;
	};

	it.each([
		["a short trip keeps the whole bounce", 50],
		["a trip just past the cap", 100],
		["a page", 770],
		["seven pages", 7 * 770],
	])("%s swings no further past its mark than the cap", (_, distance) => {
		const spring = cappedSpring(MORPH_SPRING, distance, MOST_TRIP_OVERSHOOT);
		expect(peakPast(spring, distance)).toBeLessThanOrEqual(MOST_TRIP_OVERSHOOT + 0.5);
	});

	it("keeps the spring as it is where its bounce fits", () => {
		expect(cappedSpring(MORPH_SPRING, 50, MOST_TRIP_OVERSHOOT)).toBe(MORPH_SPRING);
	});

	it("a long trip still swings past its mark, by the cap", () => {
		const spring = cappedSpring(MORPH_SPRING, 770, MOST_TRIP_OVERSHOOT);
		expect(peakPast(spring, 770)).toBeGreaterThan(MOST_TRIP_OVERSHOOT - 2);
	});
});

describe("shake", () => {
	it.each([
		["the shake spring", SHAKE_SPRING, SHAKE_DISTANCE],
		["a spring with no bounce", HEAVY, 10],
	])("%s starts and ends at its place, at most its distance away", (_, spring, distance) => {
		const offsets = shakeOffsets(spring, distance);
		expect(offsets[0]).toBeCloseTo(0, 5);
		expect(offsets.at(-1)).toBe(0);
		expect(Math.max(...offsets.map(Math.abs))).toBeLessThanOrEqual(distance + 1e-9);
		expect(Math.max(...offsets.map(Math.abs))).toBeGreaterThan(distance * 0.9);
	});

	it("the shake spring swings back and forth a few times, each swing smaller", () => {
		const offsets = shakeOffsets(SHAKE_SPRING, SHAKE_DISTANCE);
		const peaks = offsets.filter((at, i) => {
			const before = Math.abs(offsets[i - 1] ?? 0);
			const after = Math.abs(offsets[i + 1] ?? 0);
			return i > 0 && Math.abs(at) >= before && Math.abs(at) > after;
		});
		expect(peaks.length).toBeGreaterThanOrEqual(3);
		const pairs = peaks.slice(1).map((peak, i) => [peaks[i] ?? 0, peak] as const);
		for (const [last, next] of pairs) {
			expect(Math.sign(next)).toBe(-Math.sign(last));
			expect(Math.abs(next)).toBeLessThan(Math.abs(last));
		}
	});

	it("is over about as quickly as a morph settles", () => {
		expect(shakeDuration(SHAKE_SPRING)).toBeLessThan(springDuration(MORPH_SPRING) * 2);
	});
});
