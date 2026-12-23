import { describe, expect, it } from "vitest";
import {
	faderPosition,
	KNOB_SWEEP,
	KNOB_TRAVEL,
	keyedPosition,
	knobAngle,
	knobDragged,
	spokenPosition,
	wheelTurned,
} from "#/lib/perform-controls.ts";

describe("knobDragged", () => {
	it.each<[name: string, start: number, upBy: number, fine: boolean, position: number]>([
		["a whole travel up turns it from bottom to top", 0, KNOB_TRAVEL, false, 1],
		["half a travel down from the centre", 0.5, -KNOB_TRAVEL / 2, false, 0],
		["a quarter travel up", 0.5, KNOB_TRAVEL / 4, false, 0.75],
		["four times finer with Shift", 0.5, KNOB_TRAVEL / 4, true, 0.5625],
		["no further than the top", 0.9, KNOB_TRAVEL, false, 1],
		["no further than the bottom", 0.1, -KNOB_TRAVEL, false, 0],
	])("%s", (_name, start, upBy, fine, position) => {
		expect(knobDragged(start, upBy, fine)).toBeCloseTo(position, 6);
	});
});

describe("keyedPosition", () => {
	it.each<[key: string, from: number, centre: number, to: number | null]>([
		["ArrowUp", 0.5, 0.5, 0.52],
		["ArrowRight", 0.5, 0.5, 0.52],
		["ArrowDown", 0.5, 0.5, 0.48],
		["ArrowLeft", 0.5, 0.5, 0.48],
		["PageUp", 0.5, 0.5, 0.6],
		["PageDown", 0.5, 0.5, 0.4],
		["PageUp", 0.95, 0.5, 1],
		["ArrowDown", 0.01, 0.5, 0],
		["Home", 0.7, 0.5, 0],
		["End", 0.2, 0.5, 1],
		["Enter", 0.2, 0.5, 0.5],
		["Enter", 0.2, 1, 1],
		["a", 0.5, 0.5, null],
		["Tab", 0.5, 0.5, null],
	])("%s from %s (resting at %s) goes to %s", (key, from, centre, to) => {
		const position = keyedPosition(from, key, centre);
		if (to === null) {
			expect(position).toBeNull();
		} else {
			expect(position).toBeCloseTo(to, 6);
		}
	});
});

describe("knobAngle", () => {
	it.each<[value: number, angle: number]>([
		[0, -KNOB_SWEEP / 2],
		[0.5, 0],
		[1, KNOB_SWEEP / 2],
		[0.75, KNOB_SWEEP / 4],
		[-1, -KNOB_SWEEP / 2],
		[2, KNOB_SWEEP / 2],
	])("%s points at %s°", (value, angle) => {
		expect(knobAngle(value)).toBeCloseTo(angle, 6);
	});
});

describe("faderPosition", () => {
	const track = { start: 100, length: 200 };
	it.each<[name: string, at: number, vertical: boolean, position: number]>([
		["a vertical fader's top is 1", 100, true, 1],
		["a vertical fader's bottom is 0", 300, true, 0],
		["a vertical fader's middle", 200, true, 0.5],
		["a horizontal fader's left is 0", 100, false, 0],
		["a horizontal fader's right is 1", 300, false, 1],
		["a quarter along a horizontal one", 150, false, 0.25],
		["beyond the end, the end", 500, false, 1],
		["before the start, the start", 0, false, 0],
	])("%s", (_name, at, vertical, position) => {
		expect(faderPosition(track, at, vertical)).toBeCloseTo(position, 6);
	});

	it("reads 0 on a track with no length", () => {
		expect(faderPosition({ start: 10, length: 0 }, 50, true)).toBe(0);
	});
});

describe("spokenPosition", () => {
	it.each<[value: number, centred: boolean, spoken: string]>([
		[0.5, true, "centre"],
		[0.502, true, "centre"],
		[0.75, true, "+50%"],
		[0.2, true, "−60%"],
		[1, true, "+100%"],
		[0, false, "0%"],
		[0.82, false, "82%"],
		[1, false, "100%"],
	])("%s (centred: %s) is said %s", (value, centred, spoken) => {
		expect(spokenPosition(value, centred)).toBe(spoken);
	});
});

describe("wheelTurned", () => {
	it.each([
		{ why: "a wheel's notch up", scroll: { deltaX: 0, deltaY: -150 }, fine: false, to: 0.6 },
		{ why: "a notch down", scroll: { deltaX: 0, deltaY: 150 }, fine: false, to: 0.4 },
		{ why: "scrolling right", scroll: { deltaX: 150, deltaY: 0 }, fine: false, to: 0.6 },
		{
			why: "fingers up with natural scrolling",
			scroll: { deltaX: 0, deltaY: 150, webkitDirectionInvertedFromDevice: true },
			fine: false,
			to: 0.6,
		},
		{ why: "⇧ for finer", scroll: { deltaX: 0, deltaY: -150 }, fine: true, to: 0.525 },
		{
			why: "⇧ as macOS turns it sideways",
			scroll: { deltaX: -150, deltaY: 0 },
			fine: true,
			to: 0.525,
		},
		{ why: "no further than the end", scroll: { deltaX: 0, deltaY: -9000 }, fine: false, to: 1 },
	])("$why", ({ scroll, fine, to }) => {
		expect(wheelTurned(0.5, scroll, fine)).toBeCloseTo(to, 6);
	});
});
