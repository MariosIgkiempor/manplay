import { describe, expect, it } from "vitest";
import {
	type DragState,
	IDLE_DRAG,
	type SwipeSpec,
	type TouchInput,
	type TouchStep,
	touchStep,
} from "#/lib/touch-swipe.ts";

const SHEET: SwipeSpec = { ways: ["down"], distance: 120 };
const SONG: SwipeSpec = { ways: ["left", "right", "up"], distance: 80 };

/**
 * A finger landing at the first point and moving through the rest, `ms` apart, then lifted
 * where it last was after `liftAfter` ms. Every step, in order.
 */
function drag(
	spec: SwipeSpec,
	points: readonly [number, number][],
	{ ms = 16, liftAfter = ms }: { ms?: number; liftAfter?: number } = {},
): TouchStep[] {
	let state: DragState = IDLE_DRAG;
	let at = 1000;
	const steps: TouchStep[] = [];
	const feed = (input: TouchInput) => {
		const step = touchStep(state, input, spec);
		state = step.state;
		steps.push(step);
	};
	points.forEach(([x, y], i) => {
		if (i > 0) {
			at += ms;
		}
		feed({ kind: i === 0 ? "start" : "move", x, y, at });
	});
	const [liftX, liftY] = points.at(-1) ?? [0, 0];
	feed({ kind: "end", x: liftX, y: liftY, at: at + liftAfter });
	return steps;
}

/** Points from `from` to `to` in `count` even moves after the first. */
function line(from: [number, number], to: [number, number], count: number): [number, number][] {
	return Array.from({ length: count + 1 }, (_, i) => [
		from[0] + ((to[0] - from[0]) * i) / count,
		from[1] + ((to[1] - from[1]) * i) / count,
	]);
}

const released = (steps: TouchStep[]) => steps.at(-1)?.verdict;

describe("touchStep", () => {
	it("leaves a tap alone: no drag, no verdict", () => {
		const steps = drag(SHEET, [
			[100, 100],
			[103, 104],
		]);
		expect(steps.map((s) => s.offset)).toEqual([0, 0, 0]);
		expect(released(steps)).toBeNull();
	});

	it("never starts a sideways swipe from a vertical scroll", () => {
		const steps = drag(SONG, line([200, 400], [230, 200], 10), { ms: 10 });
		// The first move past the slop is mostly up, so it is the "up" way, not sideways.
		expect(steps.every((s) => s.axis !== "x")).toBe(true);

		const sideOnly: SwipeSpec = { ways: ["left", "right"], distance: 80 };
		const scroll = drag(sideOnly, line([200, 400], [260, 100], 12), { ms: 10 });
		expect(scroll.every((s) => s.offset === 0)).toBe(true);
		expect(released(scroll)).toBeNull();
	});

	it("leaves a drag the wrong way to the page: an upward scroll does not move a sheet", () => {
		const steps = drag(SHEET, line([200, 400], [200, 100], 10));
		expect(steps.every((s) => s.offset === 0)).toBe(true);
		expect(released(steps)).toBeNull();
	});

	it("follows the finger and commits a long slow drag", () => {
		const steps = drag(SHEET, line([200, 100], [200, 300], 20), { ms: 40, liftAfter: 200 });
		expect(steps.at(-2)?.offset).toBe(200);
		expect(released(steps)).toEqual({ result: "commit", way: "down" });
	});

	it("commits a short fast fling", () => {
		const steps = drag(SHEET, line([200, 100], [200, 150], 5), { ms: 10, liftAfter: 5 });
		expect(steps.at(-1)?.offset).toBe(50);
		expect(released(steps)).toEqual({ result: "commit", way: "down" });
	});

	it("cancels a slow short drag", () => {
		const steps = drag(SHEET, line([200, 100], [200, 150], 10), { ms: 50 });
		expect(released(steps)).toEqual({ result: "cancel" });
	});

	it("does not count a fling the finger rested after", () => {
		const steps = drag(SHEET, line([200, 100], [200, 150], 5), { ms: 10, liftAfter: 300 });
		expect(released(steps)).toEqual({ result: "cancel" });
	});

	it("cancels a long drag flung back towards where it started", () => {
		const out = line([200, 100], [200, 300], 10);
		const back = line([200, 300], [200, 260], 2).slice(1);
		const steps = drag(SHEET, [...out, ...back], { ms: 10, liftAfter: 5 });
		expect(steps.at(-1)?.offset).toBe(160);
		expect(released(steps)).toEqual({ result: "cancel" });
	});

	it("clamps a drag back past its start to 0, and cancels there", () => {
		const out = line([200, 100], [200, 160], 4);
		const back = line([200, 160], [200, 40], 4).slice(1);
		const steps = drag(SHEET, [...out, ...back], { ms: 40 });
		expect(steps.at(-2)?.offset).toBe(0);
		expect(Math.min(...steps.map((s) => s.offset))).toBe(0);
		expect(released(steps)).toEqual({ result: "cancel" });
	});

	it("says which way a sideways swipe went", () => {
		const left = drag(SONG, line([300, 500], [180, 505], 6), { ms: 16 });
		expect(left.at(-1)?.offset).toBe(-120);
		expect(released(left)).toEqual({ result: "commit", way: "left" });

		const right = drag(SONG, line([100, 500], [220, 495], 6), { ms: 16 });
		expect(released(right)).toEqual({ result: "commit", way: "right" });
	});

	it("cancels when the system takes the touch away", () => {
		const start = touchStep(IDLE_DRAG, { kind: "start", x: 200, y: 100, at: 0 }, SHEET);
		const moved = touchStep(start.state, { kind: "move", x: 200, y: 400, at: 16 }, SHEET);
		const cancelled = touchStep(moved.state, { kind: "cancel", x: 200, y: 400, at: 32 }, SHEET);
		expect(moved.offset).toBe(300);
		expect(cancelled.verdict).toEqual({ result: "cancel" });
		expect(cancelled.state).toEqual(IDLE_DRAG);
	});
});
