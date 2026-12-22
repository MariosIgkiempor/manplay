import { describe, expect, it } from "vitest";
import {
	type GhostBox,
	ghostEnd,
	ghostFlight,
	HELD_SCALE,
	PICK_UP_FRAMES,
} from "#/lib/drag-motion.ts";

const ORIGIN: GhostBox = { left: 10, top: 20, width: 200, height: 30 };
const TARGET: GhostBox = { left: 400, top: 300, width: 100, height: 40 };

describe("how a drag ends", () => {
	it.each([
		[
			"dropped nowhere, it goes home to where it was picked up",
			{ kind: "returning" },
			"home",
			ORIGIN,
		],
		[
			"dropped on a target, the target takes it in",
			{ kind: "landing", into: TARGET, landing: "zone" },
			"into",
			TARGET,
		],
		[
			"moved to a new place, it goes home to that place",
			{ kind: "landing", into: TARGET, landing: "origin" },
			"home",
			TARGET,
		],
	] as const)("%s", (_, phase, kind, box) => {
		expect(ghostEnd(phase, ORIGIN)).toEqual({ kind, box });
	});
});

describe("a let-go ghost's flight", () => {
	const size = { width: 60, height: 20 };

	it.each([
		"into",
		"home",
	] as const)("ends with its middle on the middle of its end (%s)", (kind) => {
		expect(ghostFlight({ kind, box: TARGET }, size).to).toEqual({ x: 420, y: 310 });
	});

	it.each(["into", "home"] as const)("starts from the size it was held at (%s)", (kind) => {
		expect(ghostFlight({ kind, box: TARGET }, size).frames[0]).toMatchObject({
			scale: String(HELD_SCALE),
			opacity: 1,
		});
	});

	it("shrinks away into a target", () => {
		const last = ghostFlight({ kind: "into", box: TARGET }, size).frames.at(-1);
		expect(last).toMatchObject({ opacity: 0 });
		expect(last).not.toMatchObject({ scale: "1" });
	});

	it("is its own size at home before it fades", () => {
		const frames = ghostFlight({ kind: "home", box: TARGET }, size).frames;
		expect(frames.at(-2)).toMatchObject({ scale: "1", opacity: 1 });
		expect(frames.at(-1)).toMatchObject({ scale: "1", opacity: 0 });
	});
});

describe("picking up", () => {
	it("ends at the size the ghost is held at, so letting go starts where picking up ended", () => {
		expect(PICK_UP_FRAMES.at(-1)).toMatchObject({ scale: String(HELD_SCALE), opacity: 1 });
	});
});
