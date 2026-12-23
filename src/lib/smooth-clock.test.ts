import { describe, expect, it } from "vitest";
import { createSmoothClock, tick } from "#/lib/smooth-clock.ts";

const FRAME = 1000 / 60;

/** Plays for `frames` frames with an audio clock that only moves every `stepMs`. */
function play(frames: number, stepMs: number): number[] {
	const clock = createSmoothClock(10, 0);
	const shown: number[] = [];
	for (let frame = 1; frame <= frames; frame++) {
		const nowMs = frame * FRAME;
		const audio = 10 + (Math.floor(nowMs / stepMs) * stepMs) / 1000;
		shown.push(tick(clock, audio, nowMs, 1));
	}
	return shown;
}

describe("smooth clock", () => {
	it("keeps moving between the audio's coarse updates", () => {
		const clock = createSmoothClock(10, 0);
		tick(clock, 10, 0, 1);
		// The audio still reports 10 s a frame later; the clock moves on regardless.
		expect(tick(clock, 10, 16, 1)).toBeGreaterThan(10.01);
	});

	it("never steps backwards for a small correction", () => {
		const clock = createSmoothClock(10, 0);
		tick(clock, 10, 0, 1);
		expect(tick(clock, 9.95, 16, 1)).toBeGreaterThan(10);
	});

	it.each([
		{ stepMs: 40 },
		{ stepMs: 100 },
		{ stepMs: 250 },
	])("moves evenly while the audio's clock steps every $stepMs ms", ({ stepMs }) => {
		const shown = play(240, stepMs);
		const steps = shown.slice(1).map((value, index) => value - (shown[index] ?? 0));
		for (const step of steps) {
			// Within the catch-up allowance of one frame of real time: no surges, no stalls.
			expect(step).toBeGreaterThan((FRAME / 1000) * 0.95);
			expect(step).toBeLessThan((FRAME / 1000) * 1.05);
		}
	});

	it("stays with the sound", () => {
		const shown = play(600, 100);
		const truth = 10 + (600 * FRAME) / 1000;
		expect(Math.abs((shown.at(-1) ?? 0) - truth)).toBeLessThan(0.02);
	});

	it.each([
		{ speed: 1.08 },
		{ speed: 0.92 },
	])("stays with a song that plays at $speed of its speed", ({ speed }) => {
		const clock = createSmoothClock(10, 0);
		for (let frame = 1; frame <= 1200; frame++) {
			const nowMs = frame * FRAME;
			const actual = 10 + (nowMs / 1000) * speed;
			expect(Math.abs(tick(clock, actual, nowMs, speed) - actual)).toBeLessThan(0.001);
		}
	});

	it("follows a hand exactly, however little it moves", () => {
		const clock = createSmoothClock(10, 0);
		tick(clock, 10, 16, 1);
		for (const [frame, place] of [10.02, 10.01, 9.95, 9.95].entries()) {
			expect(tick(clock, place, 32 + frame * 16, 0)).toBe(place);
		}
	});

	it("goes on from where the song is when it moves again", () => {
		const clock = createSmoothClock(10, 0);
		tick(clock, 12, 16, 0);
		expect(tick(clock, 12.1, 32, 1)).toBe(12.1);
	});

	it("slows down for an audio clock that stands still, and never goes back", () => {
		const clock = createSmoothClock(10, 0);
		const shown: number[] = [];
		let audio = 10;
		for (let frame = 1; frame <= 240; frame++) {
			// WebKit after a seek: on for half a second, still for 0.42 s, then on again.
			const standing = frame > 30 && frame <= 55;
			audio += standing ? 0 : FRAME / 1000;
			shown.push(tick(clock, audio, frame * FRAME, 1));
		}
		for (const [index, value] of shown.slice(1).entries()) {
			const step = value - (shown[index] ?? 0);
			expect(step).toBeGreaterThanOrEqual(0);
			expect(step).toBeLessThan((FRAME / 1000) * 1.05);
		}
		expect(Math.abs((shown.at(-1) ?? 0) - audio)).toBeLessThan(0.02);
	});

	it.each([
		{ why: "a seek back", to: 5 },
		{ why: "a short loop coming round", to: 9.85 },
		{ why: "a seek on", to: 42 },
	])("goes at once to where $why put the song", ({ to }) => {
		const clock = createSmoothClock(10, 0);
		tick(clock, 10, 16, 1);
		expect(tick(clock, to, 32, 1)).toBe(to);
	});

	it("jumps on a seek, and holds still while paused", () => {
		expect(tick(createSmoothClock(10, 0), 42, 16, 1)).toBe(42);
		expect(tick(createSmoothClock(10, 0), 10, 500, 0)).toBe(10);
	});
});
