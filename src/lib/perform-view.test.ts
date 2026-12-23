import { describe, expect, it } from "vitest";
import {
	DEFAULT_VIEW,
	detailLook,
	isDefaultView,
	matchOf,
	type PerformView,
	performViewSchema,
	zoomSeconds,
} from "#/lib/perform-view.ts";

describe("the kept view", () => {
	it.each<[name: string, kept: unknown, read: PerformView]>([
		["nothing kept", undefined, DEFAULT_VIEW],
		["not an object", "stacked", DEFAULT_VIEW],
		["null", null, DEFAULT_VIEW],
		["an empty object", {}, DEFAULT_VIEW],
		["what the app keeps", DEFAULT_VIEW, DEFAULT_VIEW],
		["one setting kept", { layout: "turntable" }, { ...DEFAULT_VIEW, layout: "turntable" }],
		[
			"a choice this build does not have costs only that setting",
			{ layout: "stacked", waveColour: "rainbow", zoom: "8" },
			{ ...DEFAULT_VIEW, layout: "stacked", zoom: "8" },
		],
		["shortcuts hidden", { shortcuts: false }, { ...DEFAULT_VIEW, shortcuts: false }],
		["shortcuts kept as a word", { shortcuts: "off" }, DEFAULT_VIEW],
		["a zoom kept as a number", { zoom: 8 }, DEFAULT_VIEW],
		["a shape this build no longer draws", { waveShape: "outline" }, DEFAULT_VIEW],
		[
			"a setting this build does not have is dropped",
			{ controls: "slim", lasers: true },
			{ ...DEFAULT_VIEW, controls: "slim" },
		],
		[
			"columns kept in part",
			{ columns: { cover: true, year: "yes" } },
			{ ...DEFAULT_VIEW, columns: { ...DEFAULT_VIEW.columns, cover: true } },
		],
		["columns that are no object", { columns: 3, match: "dim" }, { ...DEFAULT_VIEW, match: "dim" }],
	])("%s", (_name, kept, read) => {
		expect(performViewSchema.parse(kept)).toEqual(read);
	});

	it("knows the view the app starts with", () => {
		expect(isDefaultView(DEFAULT_VIEW)).toBe(true);
		expect(isDefaultView({ ...DEFAULT_VIEW, rowDensity: "compact" })).toBe(false);
		expect(
			isDefaultView({ ...DEFAULT_VIEW, columns: { ...DEFAULT_VIEW.columns, tags: true } }),
		).toBe(false);
	});
});

describe("how a waveform is drawn", () => {
	it("is the app's own look by default", () => {
		expect(detailLook(DEFAULT_VIEW)).toEqual({
			colour: "theme",
			shape: "mirrored",
			playheadAt: 0.5,
			grid: "lines",
		});
		expect(zoomSeconds(DEFAULT_VIEW)).toBe(4);
	});

	it("follows the view", () => {
		const view: PerformView = {
			...DEFAULT_VIEW,
			waveColour: "spectrum",
			waveShape: "bottom",
			playhead: "third",
			beatGrid: "off",
			zoom: "8",
		};
		expect(detailLook(view)).toEqual({
			colour: "spectrum",
			shape: "bottom",
			playheadAt: 1 / 3,
			grid: "off",
		});
		expect(zoomSeconds(view)).toBe(8);
	});
});

describe("matchOf", () => {
	const playing = { id: 1, key: "Am", bpm: 120 };
	const song = (key: string | null, bpm: number | null) => ({ id: 2, key, bpm });

	it("has nothing to say with no song playing, or about the playing song itself", () => {
		expect(matchOf(song("Am", 120), null)).toBeNull();
		expect(matchOf(playing, playing)).toBeNull();
	});

	// Am is 8A on the Camelot wheel.
	it.each<[name: string, key: string | null, fits: boolean]>([
		["the same key", "Am", true],
		["a step up the wheel (9A)", "Em", true],
		["a step down the wheel (7A)", "Dm", true],
		["the relative major (8B)", "C", true],
		["two steps round (10A)", "Bm", false],
		["a step round in the other mode (9B)", "G", false],
		["the far side of the wheel (2A)", "Ebm", false],
		["no key", null, false],
		["a key that is none", "H#", false],
	])("key: %s", (_name, key, fits) => {
		expect(matchOf(song(key, null), playing)?.key).toBe(fits);
	});

	it("goes round the wheel from 12 to 1", () => {
		// 12A and 1A.
		expect(matchOf({ id: 2, key: "C#m", bpm: null }, { id: 1, key: "G#m", bpm: null })?.key).toBe(
			true,
		);
	});

	it.each<[name: string, bpm: number | null, fits: boolean]>([
		["the same tempo", 120, true],
		["just under 6% faster", 127, true],
		["just under 6% slower", 113, true],
		["a little more than 6% faster", 128, false],
		["a little more than 6% slower", 112, false],
		["half the tempo", 60, true],
		["double the tempo", 240, true],
		["near double", 246, true],
		["between the two", 170, false],
		["no tempo", null, false],
	])("tempo: %s", (_name, bpm, fits) => {
		expect(matchOf(song(null, bpm), playing)?.tempo).toBe(fits);
	});

	it("says nothing fits a playing song with no key or tempo", () => {
		expect(matchOf(song("Am", 120), { id: 1, key: null, bpm: null })).toEqual({
			key: false,
			tempo: false,
		});
	});
});
