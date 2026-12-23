import { beforeEach, describe, expect, it } from "vitest";
import {
	AUTOMATIC_OUTPUT,
	type Control,
	type DeckSnapshot,
	type OutputChoice,
	type PerformState,
	performStateSchema,
	toControlPosition,
} from "#/lib/api.ts";
import { activeLoopBeats } from "#/lib/perform.ts";
import {
	createPerformSimulator,
	DDJ_400,
	NOTHING_PLUGGED_IN,
	outputFor,
	type PerformSimulator,
	playingSet,
	type SimHardware,
	type SimHotCueChange,
	type SimSong,
} from "./fake-perform.ts";

/** A 120 BPM song (a beat every half second) with its first beat at 0.1 s. */
const SONG: SimSong = {
	trackId: 7,
	length: 300,
	bpm: 120,
	firstBeat: 0.1,
	hotCues: [20, null, null, null, null, null, null, null],
	cuePoint: 4,
};
/** A 124 BPM song for the other deck. */
const OTHER: SimSong = { ...SONG, trackId: 8, bpm: 124, firstBeat: 0, cuePoint: 0 };
const NO_GRID: SimSong = { ...SONG, trackId: 9, bpm: null, firstBeat: 0 };

const at = toControlPosition;
let sim: PerformSimulator;

const one = (): DeckSnapshot => sim.state().decks[0];
const two = (): DeckSnapshot => sim.state().decks[1];
const send = (...controls: Control[]) => {
	for (const control of controls) {
		sim.apply(control);
	}
};
const seek = (position: number): Control => ({ kind: "seek", deck: "one", position });
const PLAY: Control = { kind: "play", deck: "one" };

beforeEach(() => {
	sim = createPerformSimulator(DDJ_400);
	sim.load("one", SONG);
});

describe("hot cues set on a deck", () => {
	it("go to the library as the Rust session sends them, each time counted", () => {
		const kept: [number, SimHotCueChange[]][] = [];
		sim = createPerformSimulator(DDJ_400, (trackId, changes) => kept.push([trackId, [...changes]]));
		sim.load("one", SONG);
		send(
			seek(30),
			{ kind: "hotCue", deck: "one", pad: 2, button: "pressed" },
			{ kind: "hotCue", deck: "one", pad: 2, button: "released" },
			{ kind: "clearHotCue", deck: "one", pad: 0 },
		);
		expect(kept).toEqual([
			[7, [{ pad: 2, start: 30 }]],
			[7, [{ pad: 0, start: null }]],
		]);
		expect(sim.state().hotCuesKept).toBe(2);
	});
});

describe("its reports", () => {
	it("take the shape the page accepts, empty, loaded and mid-set", () => {
		expect(performStateSchema.safeParse(createPerformSimulator().state()).success).toBe(true);
		expect(performStateSchema.safeParse(sim.state()).success).toBe(true);
		playingSet(sim, SONG, OTHER);
		sim.advance(3);
		expect(performStateSchema.safeParse(sim.state()).success).toBe(true);
	});

	it("are copies the page cannot change", () => {
		const state = sim.state();
		state.decks[0].position = 99;
		expect(one().position).toBe(SONG.cuePoint);
	});

	it.each<[name: string, hardware: SimHardware, said: Partial<PerformState>]>([
		[
			"a DDJ-400 on its own sound card",
			DDJ_400,
			{
				controller: "DDJ-400",
				output: { name: "DDJ-400", headphones: true, unplugged: null },
			},
		],
		[
			"nothing plugged in",
			NOTHING_PLUGGED_IN,
			{
				controller: null,
				output: { name: "MacBook Pro Speakers", headphones: false, unplugged: null },
			},
		],
	])("say the hardware: %s", (_name, hardware, said) => {
		sim.setHardware(hardware);
		expect(sim.state()).toMatchObject(said);
	});
});

describe("the output the decks play on", () => {
	it.each<
		[name: string, choice: OutputChoice, hardware: SimHardware, output: PerformState["output"]]
	>([
		[
			"automatic, on the controller's card",
			AUTOMATIC_OUTPUT,
			DDJ_400,
			{ name: "DDJ-400", headphones: true, unplugged: null },
		],
		[
			"automatic, on the computer's without a controller",
			AUTOMATIC_OUTPUT,
			NOTHING_PLUGGED_IN,
			{ name: "MacBook Pro Speakers", headphones: false, unplugged: null },
		],
		[
			"the computer's chosen beside the controller",
			{ kind: "named", name: "MacBook Pro Speakers" },
			DDJ_400,
			{ name: "MacBook Pro Speakers", headphones: false, unplugged: null },
		],
		[
			"a chosen output unplugged, as automatic would",
			{ kind: "named", name: "DDJ-400" },
			NOTHING_PLUGGED_IN,
			{ name: "MacBook Pro Speakers", headphones: false, unplugged: "DDJ-400" },
		],
		["nothing at all", AUTOMATIC_OUTPUT, { controller: null, outputs: [] }, null],
	])("%s", (_name, choice, hardware, output) => {
		expect(outputFor(choice, hardware.outputs)).toEqual(output);
	});

	it("moves to the output chosen while running, and refuses before", () => {
		expect(() => sim.setOutput({ kind: "named", name: "MacBook Pro Speakers" })).toThrow();
		sim.start();
		const moved = sim.setOutput({ kind: "named", name: "MacBook Pro Speakers" });
		expect(moved.output?.name).toBe("MacBook Pro Speakers");
		expect(moved.decks[0].loaded).toBe(true);
		expect(sim.start(AUTOMATIC_OUTPUT).output?.name).toBe("DDJ-400");
	});
});

describe("starting and stopping", () => {
	it("runs from start to stop, keeping the decks for the next start", () => {
		expect(sim.running()).toBe(false);
		sim.start();
		send(PLAY);
		sim.stop();
		expect(sim.running()).toBe(false);
		expect(one()).toMatchObject({ loaded: true, playing: true });
		expect(sim.start().tracks).toEqual([7, null]);
	});
});

describe("loading", () => {
	it("starts a song stopped at its cue point, with its hot cues", () => {
		expect(one()).toMatchObject({
			loaded: true,
			playing: false,
			position: 4,
			cuePoint: 4,
			length: 300,
			bpm: 120,
		});
		expect(one().hotCues).toEqual(SONG.hotCues);
		expect(sim.state().tracks).toEqual([7, null]);
	});

	it("keeps the deck's tempo, key lock and mixer for the next song", () => {
		send(
			{ kind: "tempo", deck: "one", position: at(1) },
			{ kind: "keyLock", deck: "one" },
			{ kind: "equaliser", deck: "one", band: "low", position: at(0.2) },
			{ kind: "channelFader", deck: "one", position: at(0.7) },
			PLAY,
		);
		sim.load("one", OTHER);
		expect(one()).toMatchObject({
			playing: false,
			speed: 1.08,
			keyLock: true,
			fader: 0.7,
			equaliser: { low: 0.2, mid: 0.5, high: 0.5 },
		});
		expect(one().bpm).toBeCloseTo(124 * 1.08, 6);
	});
});

describe("an empty deck", () => {
	it.each<Control>([
		{ kind: "play", deck: "two" },
		{ kind: "beatLoop", deck: "two", beats: 4 },
		{ kind: "hotCue", deck: "two", pad: 0, button: "pressed" },
		{ kind: "sync", deck: "two" },
	])("ignores $kind", (control) => {
		const before = two();
		send(control);
		expect(two()).toEqual(before);
	});

	it.each<Control>([
		{ kind: "channelFader", deck: "two", position: at(0.3) },
		{ kind: "trim", deck: "two", position: at(0.3) },
		{ kind: "filter", deck: "two", position: at(0.3) },
		{ kind: "equaliser", deck: "two", band: "high", position: at(0.3) },
	])("still takes its channel's $kind", (control) => {
		send(control);
		expect(two()).not.toEqual(createPerformSimulator().state().decks[1]);
	});
});

describe("playing", () => {
	it("moves on at the deck's speed only while playing", () => {
		sim.advance(1);
		expect(one().position).toBe(4);
		send(PLAY);
		sim.advance(1);
		expect(one().position).toBeCloseTo(5, 6);
		send({ kind: "tempo", deck: "one", position: at(0) });
		sim.advance(1);
		expect(one().position).toBeCloseTo(5.92, 6);
		expect(one().bpm).toBeCloseTo(110.4, 6);
	});

	it("stops at the end of the song", () => {
		send(seek(299.5), PLAY);
		sim.advance(2);
		expect(one()).toMatchObject({ position: 300, playing: false });
	});

	it("pulses its level while playing and lets it fall when stopped", () => {
		send(PLAY);
		sim.advance(0.1);
		const playing = one().level;
		expect(playing).toBeGreaterThan(0);
		send(PLAY);
		sim.advance(0.1);
		expect(one().level).toBeLessThan(playing);
	});
});

describe("CUE", () => {
	it("on a playing deck, goes back to the cue point and stops", () => {
		send(seek(50), PLAY, { kind: "cue", deck: "one", button: "pressed" });
		expect(one()).toMatchObject({ playing: false, position: 4 });
	});

	it("on a stopped deck elsewhere, moves the cue point there", () => {
		send(seek(50), { kind: "cue", deck: "one", button: "pressed" });
		expect(one()).toMatchObject({ playing: false, cuePoint: 50 });
	});

	it("held on the cue point, plays until let go and goes back", () => {
		send({ kind: "cue", deck: "one", button: "pressed" });
		sim.advance(1);
		expect(one()).toMatchObject({ playing: true, position: 5 });
		send({ kind: "cue", deck: "one", button: "released" });
		expect(one()).toMatchObject({ playing: false, position: 4 });
	});

	it("held then PLAY pressed, keeps playing after it is let go", () => {
		send({ kind: "cue", deck: "one", button: "pressed" }, PLAY, PLAY);
		send({ kind: "cue", deck: "one", button: "released" });
		expect(one().playing).toBe(true);
	});
});

describe("hot cues", () => {
	const press = (pad: 0 | 1, button: "pressed" | "released" = "pressed"): Control => ({
		kind: "hotCue",
		deck: "one",
		pad,
		button,
	});

	it("an empty pad takes the place the song is at", () => {
		send(seek(42), press(1));
		expect(one().hotCues[1]).toBe(42);
		expect(one().playing).toBe(false);
	});

	it("a set pad on a playing deck jumps there and plays on", () => {
		send(seek(100), PLAY, press(0));
		expect(one()).toMatchObject({ position: 20, playing: true });
	});

	it("a set pad on a stopped deck plays while held", () => {
		send(seek(100), press(0));
		sim.advance(0.5);
		expect(one()).toMatchObject({ position: 20.5, playing: true });
		send(press(0, "released"));
		expect(one()).toMatchObject({ position: 20, playing: false });
	});

	it("is cleared", () => {
		send({ kind: "clearHotCue", deck: "one", pad: 0 });
		expect(one().hotCues[0]).toBeNull();
	});
});

describe("loops", () => {
	it("a beat loop starts on the beat before and holds its beats", () => {
		send(seek(10.3), { kind: "beatLoop", deck: "one", beats: 4 });
		expect(one().loopRegion).toEqual({ start: 10.1, end: 12.1, active: true });
		expect(activeLoopBeats(one())).toBeCloseTo(4, 6);
	});

	it("goes round while playing", () => {
		send(seek(10.3), { kind: "beatLoop", deck: "one", beats: 1 }, PLAY);
		sim.advance(0.5);
		expect(one().position).toBeCloseTo(10.3, 6);
	});

	it("is set by IN and OUT, and the song goes back to IN", () => {
		send(seek(30), { kind: "loopIn", deck: "one" }, seek(33), { kind: "loopOut", deck: "one" });
		expect(one()).toMatchObject({ position: 30, loopRegion: { start: 30, end: 33, active: true } });
	});

	it("ignores OUT before IN", () => {
		send(seek(30), { kind: "loopIn", deck: "one" }, seek(20), { kind: "loopOut", deck: "one" });
		expect(one().loopRegion).toBeNull();
	});

	it.each<[kind: "loopHalve" | "loopDouble", end: number]>([
		["loopHalve", 11.1],
		["loopDouble", 14.1],
	])("%s keeps its start", (kind, end) => {
		send(seek(10.3), { kind: "beatLoop", deck: "one", beats: 4 }, { kind, deck: "one" });
		expect(one().loopRegion).toMatchObject({ start: 10.1, end });
	});

	it("halved past the song, goes back to the loop's start", () => {
		send(seek(10.3), { kind: "beatLoop", deck: "one", beats: 4 }, seek(12));
		send({ kind: "loopHalve", deck: "one" });
		expect(one().position).toBe(10.1);
	});

	it("is left and gone back into by RELOOP", () => {
		send(
			seek(10.3),
			{ kind: "beatLoop", deck: "one", beats: 4 },
			{ kind: "loopToggle", deck: "one" },
		);
		expect(one().loopRegion?.active).toBe(false);
		send(seek(40), { kind: "loopToggle", deck: "one" });
		expect(one()).toMatchObject({ position: 10.1, loopRegion: { active: true } });
	});

	it("counts a song without a beat grid at 120 BPM", () => {
		sim.load("one", NO_GRID);
		send(seek(10), { kind: "beatLoop", deck: "one", beats: 2 });
		expect(one().loopRegion).toMatchObject({ start: 10, end: 11 });
	});
});

describe("beat jump", () => {
	it.each<[beats: number, position: number]>([
		[4, 52],
		[-4, 48],
		[-1000, 0],
		[1000, 300],
	])("%s beats from 50 lands at %s", (beats, position) => {
		send(seek(50), { kind: "beatJump", deck: "one", beats });
		expect(one().position).toBe(position);
	});

	it("takes an active loop along", () => {
		send(seek(10.3), { kind: "beatLoop", deck: "one", beats: 4 });
		send({ kind: "beatJump", deck: "one", beats: 4 });
		expect(one().loopRegion).toMatchObject({ start: 12.1, end: 14.1 });
	});
});

describe("jog wheel", () => {
	it("scratches a stopped song from the top", () => {
		send(seek(50), { kind: "jogTurn", deck: "one", surface: "top", ticks: 720 });
		expect(one().position).toBeCloseTo(51.8, 6);
	});

	it("holds a playing song still under a hand, and lets it go on", () => {
		send(seek(50), PLAY, { kind: "jogTouch", deck: "one", button: "pressed" });
		sim.advance(1);
		expect(one()).toMatchObject({ playing: true, moving: 0, position: 50 });
		send({ kind: "jogTouch", deck: "one", button: "released" });
		sim.advance(1);
		expect(one()).toMatchObject({ moving: 1, position: 51 });
	});

	it("nudges a playing song from the side", () => {
		send(seek(50), PLAY, { kind: "jogTurn", deck: "one", surface: "side", ticks: -10 });
		expect(one().position).toBeCloseTo(49.98, 6);
	});
});

describe("SYNC", () => {
	beforeEach(() => {
		sim.load("two", OTHER);
	});

	it("takes the other deck's tempo and lines up with its beat", () => {
		send(
			{ kind: "seek", deck: "two", position: 10.25 },
			{ kind: "seek", deck: "one", position: 30 },
			{ kind: "sync", deck: "one" },
		);
		expect(one().bpm).toBeCloseTo(124, 6);
		expect(one().speed).toBeCloseTo(124 / 120, 6);
		const intoOther = (10.25 / (60 / 124)) % 1;
		const intoThis = ((one().position - SONG.firstBeat) / (60 / 120)) % 1;
		expect(intoThis).toBeCloseTo(intoOther, 6);
	});

	it("follows the other deck's tempo while on, and stops when the tempo slider moves", () => {
		send({ kind: "sync", deck: "one" }, { kind: "tempo", deck: "two", position: at(1) });
		sim.advance(0.1);
		expect(one().bpm).toBeCloseTo(124 * 1.08, 6);
		send({ kind: "tempo", deck: "one", position: at(0.5) });
		expect(one()).toMatchObject({ sync: false, speed: 1 });
	});
});

describe("the mixer", () => {
	it.each<[name: string, control: Control, read: (state: PerformState) => unknown, value: unknown]>(
		[
			["crossfader", { kind: "crossfader", position: at(0.2) }, (s) => s.crossfader, 0.2],
			[
				"headphone cue",
				{ kind: "headphoneCue", deck: "one" },
				(s) => s.decks[0].headphoneCue,
				true,
			],
			["echo on", { kind: "effectToggle" }, (s) => s.effect.on, true],
			["echo depth", { kind: "effectDepth", position: at(0.9) }, (s) => s.effect.depth, 0.9],
			[
				"echo on deck two",
				{ kind: "effectChannel", channel: "two" },
				(s) => s.effect.channel,
				"two",
			],
			["a shorter echo", { kind: "effectBeats", steps: -1 }, (s) => s.effect.beats, 0.5],
			[
				"a much longer echo, no longer than 4",
				{ kind: "effectBeats", steps: 9 },
				(s) => s.effect.beats,
				4,
			],
			[
				"a much shorter echo, no shorter than 1/8",
				{ kind: "effectBeats", steps: -9 },
				(s) => s.effect.beats,
				0.125,
			],
		],
	)("%s", (_name, control, read, value) => {
		send(control);
		expect(read(sim.state())).toBe(value);
	});

	it.each<[crossfader: number, heard: boolean]>([
		[0, true],
		[0.5, true],
		[1, false],
	])("hears deck one on the master with the crossfader at %s: %s", (crossfader, heard) => {
		send(PLAY, { kind: "crossfader", position: at(crossfader) });
		sim.advance(0.1);
		expect(sim.state().masterLevel[0] > 0).toBe(heard);
	});

	it("hears nothing with the fader down", () => {
		send(PLAY, { kind: "channelFader", deck: "one", position: at(0) });
		sim.advance(0.1);
		expect(sim.state().masterLevel).toEqual([0, 0]);
	});
});

describe("the perform-set scenario", () => {
	it("opens on two songs playing, deck one in a four-beat loop, deck two synced to it", () => {
		const set = createPerformSimulator(DDJ_400);
		playingSet(set, SONG, OTHER);
		const state = set.state();
		expect(state.tracks).toEqual([7, 8]);
		expect(state.decks.map((deck) => deck.playing)).toEqual([true, true]);
		expect(activeLoopBeats(state.decks[0])).toBeCloseTo(4, 6);
		expect(state.decks[1]).toMatchObject({ sync: true, headphoneCue: true });
		expect(state.decks[1].bpm).toBeCloseTo(120, 6);
		expect(state.effect).toMatchObject({ on: true, channel: "two", beats: 0.5 });
		expect(state.decks[0].hotCues[4]).not.toBeNull();
	});
});
