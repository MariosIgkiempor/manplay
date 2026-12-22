import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import type { PerformState } from "#/lib/api.ts";
import {
	createDdjMapping,
	DDJ_MODELS,
	type DdjAction,
	type DdjModel,
	ddjLights,
	type LitBy,
	lightChanges,
	modelOfPort,
	type ShortMessage,
} from "./ddj-midi.ts";
import { createPerformSimulator, DDJ_400, playingSet, type SimSong } from "./fake-perform.ts";

/**
 * `ddj-cases.json` is what this mapping reads and lights, written by this file
 * (`UPDATE_DDJ_CASES=1 bun x vitest run src/harness/ddj-midi.test.ts`, then `bun x biome format --write`) and read by the Rust
 * mapping's tests, so the two cannot drift: a change here that Rust does not share fails there.
 */
const CASES_FILE = fileURLToPath(new URL("./ddj-cases.json", import.meta.url));

/** Each message of the sweep is read alone, by a mapping that has heard nothing before. */
const SWEEP = {
	statuses: [
		0x80, 0x81, 0x90, 0x91, 0x92, 0x93, 0x94, 0x95, 0x96, 0x97, 0x98, 0x99, 0x9a, 0xb0, 0xb1, 0xb4,
		0xb6,
	],
	values: [0x00, 0x7f],
};

interface Read {
	model: DdjModel;
	message: ShortMessage;
	action: DdjAction;
}

interface Sequence {
	name: string;
	model: DdjModel;
	messages: ShortMessage[];
	/** What each message reads as, after the ones before it. */
	actions: (DdjAction | null)[];
}

interface Lights {
	name: string;
	state: Pick<PerformState, "decks" | "crossfader" | "masterLevel" | "effect">;
	lights: ShortMessage[];
}

interface Cases {
	sweep: typeof SWEEP;
	/** Every message of the sweep that reads as something; the rest read as nothing. */
	reads: Read[];
	sequences: Sequence[];
	lights: Lights[];
}

function sweepReads(): Read[] {
	return DDJ_MODELS.flatMap((model) =>
		SWEEP.statuses.flatMap((status) =>
			Array.from({ length: 0x80 }, (_, data1) => data1).flatMap((data1) =>
				SWEEP.values.flatMap((data2): Read[] => {
					const message: ShortMessage = [status, data1, data2];
					const action = createDdjMapping(model).read(message);
					return action === null ? [] : [{ model, message, action }];
				}),
			),
		),
	);
}

const SEQUENCES: Omit<Sequence, "actions">[] = [
	{
		name: "a 14-bit knob waits for its second half: the tempo slider at its centre",
		model: "ddj400",
		messages: [
			[0xb0, 0x00, 0x40],
			[0xb0, 0x20, 0x00],
		],
	},
	{
		name: "the crossfader all the way over, then all the way back",
		model: "ddj400",
		messages: [
			[0xb6, 0x1f, 0x7f],
			[0xb6, 0x3f, 0x7f],
			[0xb6, 0x1f, 0x00],
			[0xb6, 0x3f, 0x00],
		],
	},
	{
		name: "each deck keeps its own halves: deck two's low band, then deck one's",
		model: "ddj400",
		messages: [
			[0xb1, 0x0f, 0x7f],
			[0xb0, 0x0f, 0x40],
			[0xb1, 0x2f, 0x7f],
			[0xb0, 0x2f, 0x00],
		],
	},
	{
		name: "the filters, the trim and the channel fader",
		model: "ddjFlx4",
		messages: [
			[0xb6, 0x17, 0x40],
			[0xb6, 0x37, 0x00],
			[0xb6, 0x18, 0x00],
			[0xb6, 0x38, 0x00],
			[0xb1, 0x04, 0x7f],
			[0xb1, 0x24, 0x7f],
			[0xb0, 0x13, 0x40],
			[0xb0, 0x33, 0x00],
		],
	},
	{
		name: "the DDJ-400's effect switch names its channel at each stop",
		model: "ddj400",
		messages: [
			[0x94, 0x10, 0x7f],
			[0x94, 0x14, 0x7f],
			[0x94, 0x11, 0x7f],
			[0x94, 0x11, 0x00],
		],
	},
	{
		name: "the DDJ-FLX4's effect switch says on or off for each deck",
		model: "ddjFlx4",
		messages: [
			[0x94, 0x10, 0x7f],
			[0x95, 0x11, 0x7f],
			[0x94, 0x10, 0x00],
			[0x95, 0x11, 0x00],
			[0x94, 0x11, 0x7f],
		],
	},
	{
		name: "messages that are no button or knob",
		model: "ddj400",
		messages: [
			[0xf8, 0x00, 0x00],
			[0x90, 0x0b, 0x80],
			[0xe0, 0x00, 0x40],
		],
	},
];

/** A 120 BPM song (a beat every half second). */
const SONG: SimSong = {
	trackId: 7,
	length: 300,
	bpm: 120,
	firstBeat: 0,
	hotCues: [20, null, 64, null, null, null, null, null],
	cuePoint: 4,
};

/** A level the lights round the same way in Rust's 32 bits: a whole number once times 150. */
const steady = (level: number) => Math.round(level * 50) / 50;

function litState(state: PerformState): Lights["state"] {
	const decks = state.decks.map((deck) => ({ ...deck, level: steady(deck.level) }));
	return {
		decks: [decks[0], decks[1]] as PerformState["decks"],
		crossfader: state.crossfader,
		masterLevel: [steady(state.masterLevel[0]), steady(state.masterLevel[1])],
		effect: state.effect,
	};
}

function lightCases(): Lights[] {
	const empty = createPerformSimulator(DDJ_400);
	const cued = createPerformSimulator(DDJ_400);
	cued.load("one", SONG);
	const playing = createPerformSimulator(DDJ_400);
	playingSet(playing, SONG, { ...SONG, trackId: 8, bpm: 124 });
	const leftLoop = createPerformSimulator(DDJ_400);
	leftLoop.load("two", SONG);
	leftLoop.apply({ kind: "beatLoop", deck: "two", beats: 8 });
	leftLoop.apply({ kind: "loopToggle", deck: "two" });
	leftLoop.apply({ kind: "seek", deck: "two", position: 30 });
	return [
		{ name: "nothing loaded", sim: empty },
		{ name: "a song waiting on its cue point", sim: cued },
		{ name: "two songs playing mid-set", sim: playing },
		{ name: "a loop that was left", sim: leftLoop },
	].map(({ name, sim }) => {
		const state = litState(sim.state());
		return { name, state, lights: ddjLights(state) };
	});
}

function builtCases(): Cases {
	return {
		sweep: SWEEP,
		reads: sweepReads(),
		sequences: SEQUENCES.map((sequence) => {
			const mapping = createDdjMapping(sequence.model);
			return { ...sequence, actions: sequence.messages.map((message) => mapping.read(message)) };
		}),
		lights: lightCases(),
	};
}

describe("the DDJ mapping in the browser", () => {
	it("is what ddj-cases.json holds, which the Rust mapping is tested against", () => {
		// Through JSON, as the file holds them: a typed array's bytes as a list.
		const built: unknown = JSON.parse(JSON.stringify(builtCases()));
		const { UPDATE_DDJ_CASES: update } = process.env;
		if (update) {
			writeFileSync(CASES_FILE, `${JSON.stringify(built, null, "\t")}\n`);
		}
		expect(JSON.parse(readFileSync(CASES_FILE, "utf8"))).toEqual(built);
	});

	it.each([
		["DDJ-400", "ddj400"],
		["DDJ-400:DDJ-400 MIDI 1 24:0", "ddj400"],
		["ddj-flx4", "ddjFlx4"],
		["IAC Driver Bus 1", null],
	])("knows the controller of the port %s", (port, model) => {
		expect(modelOfPort(port)).toBe(model);
	});

	it("reads a pressed PLAY as play and its release as nothing", () => {
		const mapping = createDdjMapping("ddj400");
		expect(mapping.read([0x90, 0x0b, 0x7f])).toEqual({ control: { kind: "play", deck: "one" } });
		expect(mapping.read([0x90, 0x0b, 0x00])).toBeNull();
	});

	it("sends every light to a controller just plugged in, then only what changed", () => {
		const sim = createPerformSimulator(DDJ_400);
		sim.load("one", SONG);
		const before: LitBy = sim.state();
		sim.apply({ kind: "play", deck: "one" });
		const after: LitBy = sim.state();
		expect(lightChanges(null, after)).toEqual(ddjLights(after));
		// PLAY and its SHIFT twin light up; CUE and its twin go out as the song leaves the cue point.
		expect(lightChanges(before, after)).toEqual([
			[0x90, 0x0b, 0x7f],
			[0x90, 0x47, 0x7f],
			[0x90, 0x0c, 0x00],
			[0x90, 0x48, 0x00],
		]);
	});
});
