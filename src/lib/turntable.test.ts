import { describe, expect, it } from "vitest";
import {
	ARM,
	armAngle,
	type Platter,
	platterTurns,
	restingPlatter,
	stickerAngle,
	TURN,
	turnedRound,
	turnPlatter,
} from "#/lib/turntable.ts";

const FRAME = 1 / 60;

/** The platter after `seconds` of a song that moves `speed` seconds a second from `from`. */
function run(from: Platter, seconds: number, speed: number): Platter {
	let platter = from;
	for (let frame = 0; frame < Math.round(seconds / FRAME); frame++) {
		platter = turnPlatter(platter, platter.place + speed * FRAME, FRAME, false);
	}
	return platter;
}

describe("the tonearm", () => {
	it.each<[name: string, on: boolean, position: number, length: number, angle: number]>([
		["off the record", false, 100, 300, ARM.rest],
		["on the first groove at the start", true, 0, 300, ARM.first],
		["on the last groove at the end", true, 300, 300, ARM.last],
		["halfway in halfway through", true, 150, 300, (ARM.first + ARM.last) / 2],
		["no further in than the last groove", true, 400, 300, ARM.last],
		["no further out than the first", true, -5, 300, ARM.first],
		["on the first groove of a song of no length", true, 10, 0, ARM.first],
	])("%s", (_name, on, position, length, angle) => {
		expect(armAngle(on, position, length)).toBeCloseTo(angle);
	});
});

describe("the platter", () => {
	it("turns at 33⅓ rpm", () => {
		expect(TURN).toBeCloseTo((100 / 3 / 60) * 360);
	});

	it("gets to speed over a moment, not at once", () => {
		const start = restingPlatter(60);
		expect(run(start, 0.1, 1).speed).toBeLessThan(TURN * 0.5);
		expect(run(start, 2, 1).speed).toBeCloseTo(TURN, 0);
	});

	it("turns as fast as the song moves", () => {
		expect(run(restingPlatter(0), 3, 1.08).speed).toBeCloseTo(TURN * 1.08, 0);
		expect(run(restingPlatter(60), 3, -1).speed).toBeCloseTo(-TURN, 0);
	});

	it("runs down after a pause, then is at rest", () => {
		const playing = run(restingPlatter(0), 3, 1);
		const justPaused = run(playing, 0.1, 0);
		expect(justPaused.speed).toBeGreaterThan(TURN * 0.5);
		expect(justPaused.angle).toBeGreaterThan(playing.angle);
		expect(platterTurns(justPaused, false)).toBe(true);
		expect(platterTurns(run(playing, 3, 0), false)).toBe(false);
	});

	it("is kept turning while the deck plays, whatever its speed", () => {
		expect(platterTurns(restingPlatter(0), true)).toBe(true);
		expect(platterTurns(restingPlatter(0), false)).toBe(false);
	});

	it("is where the song is after a jump, without gaining speed from it", () => {
		const stopped = restingPlatter(10);
		const jumped = turnPlatter(stopped, 70, FRAME, false);
		expect(jumped.angle).toBeCloseTo(70 * TURN);
		expect(jumped.speed).toBe(0);
	});

	it("keeps its speed as a short loop comes round", () => {
		const playing = run(restingPlatter(20), 3, 1);
		const round = turnPlatter(playing, playing.place - 0.47, FRAME, false);
		expect(round.speed).toBe(playing.speed);
		expect(round.angle).toBeCloseTo(playing.angle - 0.47 * TURN);
	});

	it("stays on its song through frames of uneven length", () => {
		let platter = run(restingPlatter(0), 3, 1);
		for (let frame = 0; frame < 600; frame++) {
			const length = frame % 60 === 0 ? 0.04 : FRAME;
			platter = turnPlatter(platter, platter.place + length, length, false);
		}
		const stopped = run(platter, 3, 0);
		expect(stopped.angle).toBeCloseTo(stopped.place * TURN, 0);
	});

	it("comes back to where the song is after a pause and a play", () => {
		// What it loses getting to speed it gains running down, so the stickers stay true.
		const played = run(run(run(restingPlatter(0), 4, 1), 3, 0), 4, 1);
		const stopped = run(played, 3, 0);
		expect(stopped.angle).toBeCloseTo(stopped.place * TURN, 0);
	});

	it("does not fling the record after the page slept", () => {
		const playing = run(restingPlatter(0), 3, 1);
		const woke = turnPlatter(playing, playing.place + 0.2, 0.2, false);
		expect(woke.speed).toBeLessThan(TURN * 2.5);
	});

	it("has no weight under Reduce Motion: it is only where the song is", () => {
		const playing = run(restingPlatter(0), 3, 1);
		expect(turnPlatter(playing, 12, FRAME, true)).toEqual(restingPlatter(12));
	});
});

describe("a hot cue's sticker", () => {
	it.each<[cue: number, turned: number]>([
		[0, 0],
		[0.45, 90],
		[1.8, 0],
		[2.7, 180],
	])("is at the top when the song is at %s s", (cue, turned) => {
		// The record has turned `turned` degrees at the cue; the sticker is that far back.
		expect((((stickerAngle(cue) + turned) % 360) + 360) % 360).toBeCloseTo(0);
	});
});

describe("a hand on the record", () => {
	it("has it follow closely, and leaves its stickers true once it stops", () => {
		let platter = run(restingPlatter(0), 3, 1);
		for (let frame = 0; frame < 60; frame++) {
			platter = turnPlatter(platter, platter.place - FRAME, FRAME, false, true);
		}
		// Within a hand's lag of its song: about 8° at the song's own speed.
		expect(Math.abs(platter.angle - platter.place * TURN)).toBeLessThan(10);
		platter = run(run(platter, 1, 1), 4, 0);
		expect(platter.angle).toBeCloseTo(platter.place * TURN, 1);
	});

	it.each([
		{ why: "clockwise", from: [1, 0], to: [0, 1], turned: 90 },
		{ why: "anticlockwise", from: [0, 1], to: [1, 0], turned: -90 },
		{ why: "the short way over the seam", from: [-1, 0.1], to: [-1, -0.1], turned: 11.42 },
		{ why: "not at all when drawn straight out", from: [1, 0], to: [2, 0], turned: 0 },
	] as const)("turns $why", ({ from, to, turned }) => {
		const at = ([x, y]: readonly [number, number]) => ({ x: x + 5, y: y + 5 });
		expect(turnedRound({ x: 5, y: 5 }, at(from), at(to))).toBeCloseTo(turned, 1);
	});
});
