import { beforeEach, describe, expect, it } from "vitest";
import { createPerformSimulator, type PerformSimulator } from "#/harness/fake-perform.ts";
import { keyPlay } from "#/lib/perform-keys.ts";
import { performShortcut } from "#/lib/shortcuts.ts";

const SONG = {
	trackId: 1,
	length: 300,
	bpm: 120,
	firstBeat: 0,
	cuePoint: 0,
	hotCues: [],
};

let sim: PerformSimulator;
beforeEach(() => {
	sim = createPerformSimulator();
	sim.start();
	sim.load("two", SONG);
});

describe("keyPlay", () => {
	it.each([
		{
			action: "Cue",
			press: { kind: "cue", button: "pressed" },
			release: { kind: "cue", button: "released" },
		},
		{
			action: "PadC",
			press: { kind: "hotCue", pad: 2, button: "pressed" },
			release: { kind: "hotCue", pad: 2, button: "released" },
		},
		{ action: "ClearD", press: { kind: "clearHotCue", pad: 3 } },
		{ action: "Play", press: { kind: "play" } },
		{ action: "Loop", press: { kind: "beatLoop", beats: 4 } },
		{ action: "JumpBack", press: { kind: "beatJump", beats: -4 }, repeats: true },
	] as const)("$action works deck two", ({ action, press, ...rest }) => {
		const release = "release" in rest ? { release: { ...rest.release, deck: "two" } } : {};
		const repeats = "repeats" in rest ? { repeats: true } : {};
		expect(keyPlay(performShortcut("two", action), sim.state())).toEqual({
			press: { ...press, deck: "two" },
			...release,
			...repeats,
		});
	});

	it("leaves the loop the deck is in", () => {
		sim.apply({ kind: "beatLoop", deck: "two", beats: 8 });
		expect(keyPlay(performShortcut("two", "Loop"), sim.state())?.press).toEqual({
			kind: "loopToggle",
			deck: "two",
		});
	});

	it("does nothing on an empty deck but cue its channel in the headphones", () => {
		expect(keyPlay(performShortcut("one", "Play"), sim.state())).toBeNull();
		expect(keyPlay(performShortcut("one", "Headphones"), sim.state())?.press.kind).toBe(
			"headphoneCue",
		);
	});

	it.each([
		{ id: "crossfadeOne", from: 0.5, to: 0.45 },
		{ id: "crossfadeOne", from: 0.02, to: 0 },
		{ id: "crossfadeTwo", from: 0.98, to: 1 },
		{ id: "crossfadeCentre", from: 0.9, to: 0.5 },
	] as const)("$id takes the crossfader from $from to $to", ({ id, from, to }) => {
		const state = {
			...sim.state(),
			crossfader: from as ReturnType<typeof sim.state>["crossfader"],
		};
		expect(keyPlay(id, state)?.press).toEqual({ kind: "crossfader", position: to });
	});
});
