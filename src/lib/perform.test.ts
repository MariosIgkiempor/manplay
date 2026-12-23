import { afterEach, describe, expect, it, vi } from "vitest";
import {
	type Control,
	type DeckSnapshot,
	type LoopRegion,
	type PerformState,
	toControlPosition,
} from "#/lib/api.ts";
import type { Cue } from "#/lib/cues.ts";
import {
	activeLoopBeats,
	audibleOnMaster,
	beatsLabel,
	canLoad,
	deckCues,
	deckForLoad,
	deckTimeAt,
	heardSong,
	OUTPUT_KEY,
	recordHand,
	startsThePlayer,
	storedOutput,
	tempoPercent,
} from "#/lib/perform.ts";
import { isMac } from "#/lib/platform.ts";
import { setWaveformShown } from "#/lib/use-waveform-shown.ts";

const at = toControlPosition;

function deck(changes: Partial<DeckSnapshot> = {}): DeckSnapshot {
	return {
		loaded: true,
		playing: false,
		position: 60,
		length: 300,
		cuePoint: 0,
		speed: 1,
		moving: 0,
		scratching: false,
		tempo: at(0.5),
		bpm: 120,
		hotCues: [null, null, null, null, null, null, null, null],
		loopRegion: null,
		sync: false,
		keyLock: false,
		headphoneCue: false,
		level: 0.5,
		trim: at(0.5),
		fader: at(1),
		filter: at(0.5),
		equaliser: { low: at(0.5), mid: at(0.5), high: at(0.5) },
		...changes,
	};
}

interface Mix {
	one?: Partial<DeckSnapshot>;
	two?: Partial<DeckSnapshot>;
	crossfader?: number;
}

function mix({ one = {}, two = {}, crossfader = 0.5 }: Mix = {}): PerformState {
	return {
		decks: [deck(one), deck(two)],
		crossfader: at(crossfader),
		masterLevel: [0, 0],
		effect: { on: false, depth: at(0.5), beats: 1, channel: "master" },
		tracks: [1, 2],
		controller: "DDJ-400",
		output: { name: "DDJ-400", headphones: true, unplugged: null },
		hotCuesKept: 0,
		hotCuesNotKept: null,
	};
}

const PLAYING = { playing: true };

describe("audibleOnMaster and canLoad", () => {
	it.each<[name: string, state: PerformState, heard: boolean]>([
		["a stopped deck", mix(), false],
		["a playing deck, fader up, crossfader centred", mix({ one: PLAYING }), true],
		["a playing deck with its fader down", mix({ one: { ...PLAYING, fader: at(0) } }), false],
		["a fader a hair off the bottom", mix({ one: { ...PLAYING, fader: at(0.005) } }), false],
		["a fader just up", mix({ one: { ...PLAYING, fader: at(0.05) } }), true],
		["the crossfader all the way to deck two", mix({ one: PLAYING, crossfader: 1 }), false],
		["the crossfader a hair short of deck two", mix({ one: PLAYING, crossfader: 0.995 }), false],
		["the crossfader all the way to deck one", mix({ one: PLAYING, crossfader: 0 }), true],
	])("deck one, %s", (_name, state, heard) => {
		expect(audibleOnMaster(state, "one")).toBe(heard);
		expect(canLoad(state, "one", true)).toBe(!heard);
		expect(canLoad(state, "one", false)).toBe(true);
	});

	it.each<[crossfader: number, heard: boolean]>([
		[0, false],
		[0.005, false],
		[0.5, true],
		[1, true],
	])("deck two with the crossfader at %s", (crossfader, heard) => {
		expect(audibleOnMaster(mix({ two: PLAYING, crossfader }), "two")).toBe(heard);
	});
});

describe("heardSong", () => {
	it.each<[name: string, state: PerformState, song: number | null]>([
		["nothing playing", mix(), null],
		["deck one on the master", mix({ one: PLAYING }), 1],
		["deck two on the master", mix({ two: PLAYING }), 2],
		["both on the master: the first", mix({ one: PLAYING, two: PLAYING }), 1],
		[
			"deck one faded out, deck two on the master",
			mix({ one: { ...PLAYING, fader: at(0) }, two: PLAYING }),
			2,
		],
		["only a deck playing unheard", mix({ two: { ...PLAYING, fader: at(0) } }), 2],
	])("%s", (_name, state, song) => {
		expect(heardSong(state)).toBe(song);
	});
});

describe("deckForLoad", () => {
	it.each<[name: string, state: PerformState, lockOn: boolean, deck: "one" | "two"]>([
		["both stopped: deck one", mix(), true, "one"],
		["deck one playing: deck two", mix({ one: PLAYING }), true, "two"],
		["deck two playing: deck one", mix({ two: PLAYING }), true, "one"],
		[
			"both playing, deck one faded out",
			mix({ one: { ...PLAYING, fader: at(0) }, two: PLAYING }),
			true,
			"one",
		],
		[
			"both playing, deck two crossfaded away",
			mix({ one: PLAYING, two: PLAYING, crossfader: 0 }),
			true,
			"two",
		],
		[
			"both heard, lock on: deck one, which refuses",
			mix({ one: PLAYING, two: PLAYING }),
			true,
			"one",
		],
		["both heard, lock off: deck one", mix({ one: PLAYING, two: PLAYING }), false, "one"],
	])("%s", (_name, state, lockOn, expected) => {
		expect(deckForLoad(state, lockOn)).toBe(expected);
	});
});

describe("deckTimeAt", () => {
	const loop: LoopRegion = { start: 60, end: 62, active: true };
	it.each<[name: string, changes: Partial<DeckSnapshot>, msLater: number, time: number]>([
		["a stopped deck stays put", { position: 60 }, 250, 60],
		["a playing deck runs on", { playing: true, moving: 1, position: 60 }, 250, 60.25],
		["at its speed", { playing: true, moving: 1.08, position: 60 }, 500, 60.54],
		["no further than half a second", { playing: true, moving: 1, position: 60 }, 2000, 60.5],
		[
			"not backwards for a report from the future",
			{ playing: true, moving: 1, position: 60 },
			-100,
			60,
		],
		[
			"round an active loop",
			{ playing: true, moving: 1, position: 61.9, loopRegion: loop },
			300,
			60.2,
		],
		[
			"not round a loop that was left",
			{ playing: true, moving: 1, position: 61.9, loopRegion: { ...loop, active: false } },
			300,
			62.2,
		],
		[
			"not round a loop it is past",
			{ playing: true, moving: 1, position: 63, loopRegion: loop },
			300,
			63.3,
		],
		[
			"stays under a hand that holds a playing song",
			{ playing: true, moving: 0, scratching: true, position: 60 },
			250,
			60,
		],
		[
			"goes back with the hand",
			{ playing: true, moving: -2, scratching: true, position: 60 },
			30,
			59.94,
		],
		[
			"goes with the hand on a stopped deck",
			{ moving: 2, scratching: true, position: 60 },
			30,
			60.06,
		],
		[
			"a hand takes it out of a loop",
			{ playing: true, moving: 2, scratching: true, position: 61.9, loopRegion: loop },
			100,
			62.1,
		],
		["not past the end", { playing: true, moving: 1, position: 299.9, length: 300 }, 400, 300],
	])("%s", (_name, changes, msLater, time) => {
		expect(deckTimeAt({ deck: deck(changes), at: 1000 }, 1000 + msLater)).toBeCloseTo(time, 6);
	});
});

describe("tempoPercent", () => {
	it.each<[speed: number, shown: string]>([
		[1, "0.0%"],
		[1.024, "+2.4%"],
		[0.94, "−6.0%"],
		[1.0004, "0.0%"],
		[1.08, "+8.0%"],
	])("%s reads %s", (speed, shown) => {
		expect(tempoPercent(speed)).toBe(shown);
	});
});

describe("beatsLabel", () => {
	it.each<[beats: number, shown: string]>([
		[1 / 8, "1/8"],
		[1 / 2, "1/2"],
		[1, "1"],
		[4, "4"],
		[16, "16"],
	])("%s beats read %s", (beats, shown) => {
		expect(beatsLabel(beats)).toBe(shown);
	});
});

describe("activeLoopBeats", () => {
	const fourBeats: LoopRegion = { start: 10, end: 12, active: true };
	it.each<[name: string, changes: Partial<DeckSnapshot>, beats: number | null]>([
		["no loop", {}, null],
		["a loop that was left", { loopRegion: { ...fourBeats, active: false } }, null],
		["no beat grid", { loopRegion: fourBeats, bpm: null }, null],
		["four beats at the song's own tempo", { loopRegion: fourBeats }, 4],
		// Synced 5% faster, the engine reports 126 BPM; the loop still holds four of the song's beats.
		["four beats played faster", { loopRegion: fourBeats, speed: 1.05, bpm: 126 }, 4],
		["four beats played slower", { loopRegion: fourBeats, speed: 0.92, bpm: 110.4 }, 4],
	])("%s", (_name, changes, beats) => {
		const counted = activeLoopBeats(deck(changes));
		if (beats === null) {
			expect(counted).toBeNull();
		} else {
			expect(counted).toBeCloseTo(beats, 6);
		}
	});
});

describe("deckCues", () => {
	const library: Cue[] = [
		{ slot: 0, start: 1, name: "Drop", color: "#ff0000", main: false },
		{ slot: 2, start: 5, name: "", color: "", main: false },
	];

	it("draws each set pad and the cue point", () => {
		const cues = deckCues(
			{ hotCues: [12, null, 30, null, null, null, null, 90], cuePoint: 4 },
			library,
		);
		expect(cues.map((cue) => [cue.slot, cue.start, cue.main])).toEqual([
			[0, 12, false],
			[2, 30, false],
			[7, 90, false],
			[null, 4, true],
		]);
	});

	it("takes the library's name and colour, the pad's own colour when it has none", () => {
		const [first, second, last] = deckCues(
			{ hotCues: [12, null, 30, null, null, null, null, 90], cuePoint: 0 },
			library,
		);
		expect(first).toMatchObject({ name: "Drop", color: "#ff0000" });
		expect(second?.color).not.toBe("");
		expect(last?.name).toBe("");
	});
});

describe("storedOutput", () => {
	afterEach(() => {
		vi.unstubAllGlobals();
	});

	/** This device's storage, holding `stored` under the output's key when it is a string. */
	function keep(stored: string | null) {
		vi.stubGlobal("localStorage", {
			getItem: (key: string) => (key === OUTPUT_KEY ? stored : null),
		});
	}

	it.each<[name: string, stored: string | null, choice: unknown]>([
		["nothing kept", null, { kind: "automatic" }],
		["automatic", '{"kind":"automatic"}', { kind: "automatic" }],
		[
			"an output by name",
			'{"kind":"named","name":"MacBook Pro Speakers"}',
			{ kind: "named", name: "MacBook Pro Speakers" },
		],
		["a named output without its name", '{"kind":"named"}', { kind: "automatic" }],
		["an empty name", '{"kind":"named","name":""}', { kind: "automatic" }],
		["an unknown kind", '{"kind":"speakers"}', { kind: "automatic" }],
		["a bare name", '"MacBook Pro Speakers"', { kind: "automatic" }],
		["no JSON at all", "MacBook Pro Speakers", { kind: "automatic" }],
	])("reads %s", (_name, stored, choice) => {
		keep(stored);
		expect(storedOutput()).toEqual(choice);
	});

	it("is Automatic where storage cannot be read", () => {
		vi.stubGlobal("localStorage", {
			getItem: () => {
				throw new Error("denied");
			},
		});
		expect(storedOutput()).toEqual({ kind: "automatic" });
	});
});

describe("recordHand", () => {
	it("turns the jog wheel as far as the song is dragged, losing nothing to rounding", () => {
		const sent: Control[] = [];
		const hand = recordHand("two", (control) => sent.push(control));
		hand.hold(60);
		for (let step = 1; step <= 100; step++) {
			hand.moveTo(60 + step * 0.009);
		}
		hand.moveTo(59.1);
		hand.letGo();
		const ticks = sent.flatMap((c) => (c.kind === "jogTurn" ? [c.ticks] : []));
		expect(ticks.reduce((sum, turned) => sum + turned, 0)).toBe(-360);
		expect(sent[0]).toEqual({ kind: "jogTouch", deck: "two", button: "pressed" });
		expect(sent.at(-1)).toEqual({ kind: "jogTouch", deck: "two", button: "released" });
	});
});

describe("startsThePlayer", () => {
	// ⌘ on a Mac, Ctrl elsewhere: the platform the tests run on.
	const mod = isMac ? { metaKey: true } : { ctrlKey: true };
	const press = (code: string, key: string, mods: Partial<KeyboardEvent> = {}) =>
		({
			code,
			key,
			shiftKey: false,
			altKey: false,
			metaKey: false,
			ctrlKey: false,
			...mods,
		}) as KeyboardEvent;

	// Each with the grid editor hidden, then shown: its keys are the player's while it shows.
	it.each([
		["Space plays and pauses", press("Space", " "), true, true],
		["⇧S shuffles", press("KeyS", "S", { shiftKey: true }), true, true],
		["T taps the grid editor's tempo", press("KeyT", "t"), false, true],
		["M is a deck's here, not mute", press("KeyM", "m"), false, false],
		["⌘→ plays the next song", press("ArrowRight", "ArrowRight", mod), true, true],
		["N is a deck's here, not tagging's next song", press("KeyN", "n"), false, false],
		["1 loads deck one here, not a hot cue", press("Digit1", "1"), false, false],
		["↓ moves the song list", press("ArrowDown", "ArrowDown"), false, false],
		["Enter loads the song", press("Enter", "Enter"), false, false],
		["⌘K searches", press("KeyK", "k", mod), false, false],
	])("%s", (_, e, hidden, shown) => {
		setWaveformShown(false);
		expect(startsThePlayer(e)).toBe(hidden);
		setWaveformShown(true);
		expect(startsThePlayer(e)).toBe(shown);
	});
});
