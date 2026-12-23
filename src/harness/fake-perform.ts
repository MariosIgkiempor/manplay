import {
	AUTOMATIC_OUTPUT,
	type Beats,
	CENTRE,
	type Control,
	type ControlPosition,
	type DeckId,
	type DeckSnapshot,
	type EffectChannel,
	type OutputChoice,
	type OutputDevice,
	PADS,
	type Pad,
	type PerformState,
	type SongSeconds,
	TOP,
	toControlPosition,
} from "#/lib/api.ts";
import { deckIndex } from "#/lib/perform.ts";

/**
 * The harness's made-up performance engine and DDJ-400: two decks and a mixer that take the
 * page's (and the made-up controller's) `Control`s the way the Rust engine does, with time that
 * moves on as `advance` is called, and levels that move while a song plays. No sound.
 */

/** What the engine knows of a song it has on a deck. */
export interface SimSong {
	trackId: number;
	length: SongSeconds;
	/** The song's own tempo; null without a beat grid. */
	bpm: number | null;
	firstBeat: SongSeconds;
	hotCues: readonly (SongSeconds | null)[];
	cuePoint: SongSeconds;
}

/** The hardware the made-up engine says it has: a controller, and the sound outputs plugged in. */
export interface SimHardware {
	controller: string | null;
	outputs: readonly OutputDevice[];
}

/** The DDJ-400's own 4-channel sound card: the headphones are on channels 3 and 4. */
const DDJ_400_CARD: OutputDevice = { name: "DDJ-400", systemDefault: false, headphones: true };
const SPEAKERS: OutputDevice = {
	name: "MacBook Pro Speakers",
	systemDefault: true,
	headphones: false,
};

/** A controller and its own sound card, beside the computer's speakers. */
export const DDJ_400: SimHardware = { controller: "DDJ-400", outputs: [DDJ_400_CARD, SPEAKERS] };

/** A computer with nothing plugged in: its speakers only. */
export const NOTHING_PLUGGED_IN: SimHardware = { controller: null, outputs: [SPEAKERS] };

/** What is plugged in with a controller called `controller`: it, and its own sound card. */
export function pluggedIn(controller: string): SimHardware {
	return { controller, outputs: [{ ...DDJ_400_CARD, name: controller }, SPEAKERS] };
}

/** A controller's sound card carries its name, as its MIDI ports do. */
const CONTROLLERS_CARD = /DDJ-(400|FLX4)/i;

/**
 * The output a choice plays on among `outputs`, as `OutputChoice::target` in Rust: the chosen one
 * when it is plugged in, else a controller's card, else the computer's own.
 */
export function outputFor(
	choice: OutputChoice,
	outputs: readonly OutputDevice[],
): PerformState["output"] {
	const chosen =
		choice.kind === "named" ? outputs.find((output) => output.name === choice.name) : undefined;
	const playing =
		chosen ??
		outputs.find((output) => CONTROLLERS_CARD.test(output.name)) ??
		outputs.find((output) => output.systemDefault);
	if (playing === undefined) {
		return null;
	}
	return {
		name: playing.name,
		headphones: playing.headphones,
		unplugged: choice.kind === "named" && chosen === undefined ? choice.name : null,
	};
}

/** The tempo slider's range either side of the centre, as the DDJ-400's default ±8%. */
const TEMPO_RANGE = 0.08;
/** One turn of the jog wheel's top moves a stopped song this far, as a record at 33⅓. */
const SECONDS_PER_TURN = 1.8;
const TICKS_PER_TURN = 720;
/** A tick of the jog wheel's side moves a playing song this far. */
const NUDGE_PER_TICK = 0.002;
const ECHO_BEATS: readonly Beats[] = [1 / 8, 1 / 4, 1 / 2, 1, 2, 4];
/** The tempo a song without a beat grid is counted in, for its loops and jumps. */
const NO_GRID_BPM = 120;

/** One deck as the made-up engine keeps it. */
interface SimDeck {
	song: SimSong | null;
	snapshot: DeckSnapshot;
	/** Where LOOP IN was pressed, waiting for LOOP OUT. */
	loopIn: SongSeconds | null;
	/** A CUE or hot cue held on a stopped deck plays until let go, then goes back here. */
	held: SongSeconds | null;
	/** A hand on the top of the jog wheel holds the song still. */
	touched: boolean;
}

function emptySnapshot(): DeckSnapshot {
	return {
		loaded: false,
		playing: false,
		position: 0,
		length: 0,
		cuePoint: 0,
		speed: 1,
		moving: 0,
		scratching: false,
		tempo: CENTRE,
		bpm: null,
		hotCues: PADS.map(() => null),
		loopRegion: null,
		sync: false,
		keyLock: false,
		headphoneCue: false,
		level: 0,
		trim: CENTRE,
		fader: TOP,
		filter: CENTRE,
		equaliser: { low: CENTRE, mid: CENTRE, high: CENTRE },
	};
}

const emptyDeck = (): SimDeck => ({
	song: null,
	snapshot: emptySnapshot(),
	loopIn: null,
	held: null,
	touched: false,
});

const speedOf = (tempo: number) => 1 + (tempo - 0.5) * 2 * TEMPO_RANGE;
const tempoOf = (speed: number) => toControlPosition((speed - 1) / (2 * TEMPO_RANGE) + 0.5);
const beatLength = (sim: SimDeck) => 60 / (sim.song?.bpm ?? NO_GRID_BPM);
const within = (sim: SimDeck, time: number) => Math.max(0, Math.min(sim.snapshot.length, time));

/** The beat at or before `time`, by the song's grid. */
function beatBefore(sim: SimDeck, time: number): SongSeconds {
	const first = sim.song?.firstBeat ?? 0;
	const period = beatLength(sim);
	return Math.max(0, first + Math.floor((time - first) / period + 1e-6) * period);
}

function setSpeed(sim: SimDeck, speed: number) {
	sim.snapshot.speed = speed;
	sim.snapshot.tempo = tempoOf(speed);
	sim.snapshot.bpm = sim.song?.bpm ? sim.song.bpm * speed : null;
}

/** SYNC: the other deck's tempo and, when turned on, its place in the beat. */
function follow(sim: SimDeck, leader: SimDeck, phase: boolean) {
	if (!(sim.song?.bpm && leader.song?.bpm && leader.snapshot.bpm)) {
		return;
	}
	setSpeed(sim, leader.snapshot.bpm / sim.song.bpm);
	if (phase) {
		const into = ((leader.snapshot.position - leader.song.firstBeat) / beatLength(leader)) % 1;
		const before = beatBefore(sim, sim.snapshot.position);
		sim.snapshot.position = within(sim, before + into * beatLength(sim));
	}
}

function setLoop(sim: SimDeck, start: SongSeconds, end: SongSeconds) {
	sim.snapshot.loopRegion = { start, end: within(sim, end), active: true };
}

/** A stopped deck plays from `at` while a button is held, and goes back there when let go. */
function playWhileHeld(sim: SimDeck, at: SongSeconds) {
	sim.held = at;
	sim.snapshot.playing = true;
}

function letGo(sim: SimDeck) {
	if (sim.held !== null) {
		sim.snapshot.playing = false;
		sim.snapshot.position = sim.held;
		sim.held = null;
	}
}

/**
 * CUE pressed: playing, back to the cue point and stop; stopped elsewhere, the cue point moves
 * here; stopped on it, the song plays while held.
 */
function pressCue(sim: SimDeck) {
	const s = sim.snapshot;
	if (s.playing) {
		s.playing = false;
		s.position = s.cuePoint;
	} else if (Math.abs(s.position - s.cuePoint) > 0.01) {
		s.cuePoint = s.position;
	} else {
		playWhileHeld(sim, s.cuePoint);
	}
}

/** A hot cue pad pressed: an empty one takes the place the song is at, a set one goes there. */
function pressHotCue(sim: SimDeck, pad: number) {
	const s = sim.snapshot;
	const set = s.hotCues[pad];
	if (set === null || set === undefined) {
		s.hotCues = s.hotCues.map((cue, at) => (at === pad ? s.position : cue));
		return;
	}
	s.position = set;
	if (!s.playing) {
		playWhileHeld(sim, set);
	}
}

function resizeLoop(sim: SimDeck, by: number) {
	const s = sim.snapshot;
	if (s.loopRegion) {
		const { start, end } = s.loopRegion;
		s.loopRegion = { ...s.loopRegion, end: within(sim, start + (end - start) * by) };
		if (s.position > s.loopRegion.end) {
			s.position = start;
		}
	}
}

function toggleLoop(sim: SimDeck) {
	const s = sim.snapshot;
	if (s.loopRegion) {
		const active = !s.loopRegion.active;
		s.loopRegion = { ...s.loopRegion, active };
		if (active && s.position > s.loopRegion.end) {
			s.position = s.loopRegion.start;
		}
	}
}

/** Jumps `beats`; a loop the song is in goes along. */
function jump(sim: SimDeck, beats: Beats) {
	const s = sim.snapshot;
	const by = beats * beatLength(sim);
	s.position = within(sim, s.position + by);
	if (s.loopRegion?.active) {
		s.loopRegion = { ...s.loopRegion, start: s.loopRegion.start + by, end: s.loopRegion.end + by };
	}
}

type DeckControl = Extract<Control, { deck: DeckId }>;
type DeckControlKind = DeckControl["kind"];

/** What each of a deck's controls does to it; `other` is the deck across the mixer. */
const DECK_CONTROLS: {
	[K in DeckControlKind]: (
		sim: SimDeck,
		control: Extract<DeckControl, { kind: K }>,
		other: SimDeck,
	) => void;
} = {
	play: (sim) => {
		sim.snapshot.playing = !sim.snapshot.playing;
		sim.held = null;
	},
	cue: (sim, { button }) => (button === "pressed" ? pressCue(sim) : letGo(sim)),
	tempo: (sim, { position }) => {
		sim.snapshot.sync = false;
		setSpeed(sim, speedOf(position));
	},
	trim: (sim, { position }) => {
		sim.snapshot.trim = position;
	},
	equaliser: (sim, { band, position }) => {
		sim.snapshot.equaliser = { ...sim.snapshot.equaliser, [band]: position };
	},
	channelFader: (sim, { position }) => {
		sim.snapshot.fader = position;
	},
	filter: (sim, { position }) => {
		sim.snapshot.filter = position;
	},
	headphoneCue: (sim) => {
		sim.snapshot.headphoneCue = !sim.snapshot.headphoneCue;
	},
	jogTouch: (sim, { button }) => {
		sim.touched = button === "pressed";
	},
	jogTurn: (sim, { surface, ticks }) => {
		const scratching = surface === "top" && (sim.touched || !sim.snapshot.playing);
		const by = scratching ? (ticks / TICKS_PER_TURN) * SECONDS_PER_TURN : ticks * NUDGE_PER_TICK;
		sim.snapshot.position = within(sim, sim.snapshot.position + by);
	},
	seek: (sim, { position }) => {
		sim.snapshot.position = within(sim, position);
	},
	hotCue: (sim, { pad, button }) => (button === "pressed" ? pressHotCue(sim, pad) : letGo(sim)),
	clearHotCue: (sim, { pad }) => {
		sim.snapshot.hotCues = sim.snapshot.hotCues.map((cue, at) => (at === pad ? null : cue));
	},
	loopIn: (sim) => {
		sim.loopIn = sim.snapshot.position;
	},
	loopOut: (sim) => {
		if (sim.loopIn !== null && sim.snapshot.position > sim.loopIn) {
			setLoop(sim, sim.loopIn, sim.snapshot.position);
			sim.snapshot.position = sim.loopIn;
			sim.loopIn = null;
		}
	},
	loopToggle: toggleLoop,
	beatLoop: (sim, { beats }) => {
		const start = beatBefore(sim, sim.snapshot.position);
		setLoop(sim, start, start + beats * beatLength(sim));
	},
	loopHalve: (sim) => resizeLoop(sim, 0.5),
	loopDouble: (sim) => resizeLoop(sim, 2),
	beatJump: (sim, { beats }) => jump(sim, beats),
	sync: (sim, _control, other) => {
		sim.snapshot.sync = !sim.snapshot.sync;
		if (sim.snapshot.sync) {
			follow(sim, other, true);
		}
	},
	keyLock: (sim) => {
		sim.snapshot.keyLock = !sim.snapshot.keyLock;
	},
};

function applyToDeck<K extends DeckControlKind>(
	control: Extract<DeckControl, { kind: K }>,
	sim: SimDeck,
	other: SimDeck,
) {
	// An empty deck takes its mixer's controls and nothing else, as the engine does.
	const mixerOnly = ["trim", "equaliser", "channelFader", "filter", "headphoneCue"];
	if (sim.snapshot.loaded || mixerOnly.includes(control.kind)) {
		DECK_CONTROLS[control.kind as K](sim, control, other);
	}
}

/** Moves a deck on `seconds` at its speed, round an active loop it is in, stopping at the end. */
function run(sim: SimDeck, seconds: number) {
	const s = sim.snapshot;
	if (!s.playing || sim.touched) {
		return;
	}
	let time = s.position + seconds * s.speed;
	const region = s.loopRegion;
	if (region?.active && s.position <= region.end && time >= region.end) {
		time = region.start + ((time - region.start) % Math.max(0.001, region.end - region.start));
	}
	if (time >= s.length) {
		time = s.length;
		s.playing = false;
	}
	s.position = time;
}

/**
 * A level that pulses on the beat, louder with the trim, quieter with the equaliser turned down;
 * falling away once the deck stops.
 */
function levelOf(sim: SimDeck, clock: number, wobbleAt: number): number {
	const s = sim.snapshot;
	if (!s.playing) {
		return s.level * 0.6;
	}
	const phase = ((s.position - (sim.song?.firstBeat ?? 0)) / beatLength(sim)) % 1;
	const kick = 1 - Math.min(1, phase * 1.6);
	const eq = (s.equaliser.low + s.equaliser.mid + s.equaliser.high) / 1.5;
	const wobble = 0.06 * Math.sin(clock * 7.3 + wobbleAt);
	return Math.max(0, (0.45 + 0.4 * kick + wobble) * s.trim * 2 * eq * 0.85);
}

export interface PerformSimulator {
	state: () => PerformState;
	/** Whether the page has the decks running (`perform_start` until `perform_stop`). */
	running: () => boolean;
	start: (output?: OutputChoice) => PerformState;
	stop: () => void;
	/** The sound outputs plugged in (`perform_outputs`). */
	outputs: () => readonly OutputDevice[];
	/** Plays on what `output` comes to (`perform_set_output`). */
	setOutput: (output: OutputChoice) => PerformState;
	apply: (control: Control) => void;
	load: (deck: DeckId, song: SimSong) => void;
	/** Moves time on by `seconds`. */
	advance: (seconds: number) => void;
	setHardware: (hardware: Partial<SimHardware>) => void;
}

/** A hot cue changed on a deck, for the library: its place, or null when cleared. */
export interface SimHotCueChange {
	pad: Pad;
	start: SongSeconds | null;
}

/**
 * The made-up engine. Hot cues set on a deck go to `keepHotCues` as the Rust session sends them
 * to the library, each time counted in `hotCuesKept`.
 */
export function createPerformSimulator(
	hardware: SimHardware = NOTHING_PLUGGED_IN,
	keepHotCues: (trackId: number, changes: readonly SimHotCueChange[]) => void = () => undefined,
): PerformSimulator {
	const decks: [SimDeck, SimDeck] = [emptyDeck(), emptyDeck()];
	const mixer = {
		crossfader: CENTRE,
		masterLevel: [0, 0] as [number, number],
		effect: {
			on: false,
			depth: CENTRE as ControlPosition,
			beats: 1 as Beats,
			channel: "master" as EffectChannel,
		},
	};
	let plugged = { ...hardware };
	let choice: OutputChoice = AUTOMATIC_OUTPUT;
	let running = false;
	/** Seconds the engine has run, for the levels' made-up movement. */
	let clock = 0;
	let hotCuesKept = 0;

	const keepChanged = (sim: SimDeck, before: readonly (SongSeconds | null)[]) => {
		const changes = PADS.flatMap((pad): SimHotCueChange[] => {
			const start = sim.snapshot.hotCues[pad] ?? null;
			return start === (before[pad] ?? null) ? [] : [{ pad, start }];
		});
		if (sim.song !== null && changes.length > 0) {
			keepHotCues(sim.song.trackId, changes);
			hotCuesKept += 1;
		}
	};

	const apply = (control: Control) => {
		switch (control.kind) {
			case "crossfader":
				mixer.crossfader = control.position;
				return;
			case "effectToggle":
				mixer.effect.on = !mixer.effect.on;
				return;
			case "effectDepth":
				mixer.effect.depth = control.position;
				return;
			case "effectBeats": {
				const at = ECHO_BEATS.indexOf(mixer.effect.beats);
				const next = Math.max(0, Math.min(ECHO_BEATS.length - 1, at + control.steps));
				mixer.effect.beats = ECHO_BEATS[next] ?? 1;
				return;
			}
			case "effectChannel":
				mixer.effect.channel = control.channel;
				return;
			default: {
				const index = deckIndex(control.deck);
				const sim = decks[index];
				const before = sim.snapshot.hotCues;
				applyToDeck(control, sim, decks[1 - index] ?? sim);
				keepChanged(sim, before);
			}
		}
	};

	const advance = (seconds: number) => {
		clock += seconds;
		decks.forEach((sim, index) => {
			const other = decks[1 - index] ?? sim;
			if (sim.snapshot.sync) {
				follow(sim, other, false);
			}
			run(sim, seconds);
			sim.snapshot.level = levelOf(sim, clock, index);
		});
		const [one, two] = decks.map((sim) => sim.snapshot.level * sim.snapshot.fader);
		const x = mixer.crossfader;
		const left = (one ?? 0) * Math.min(1, 2 * (1 - x)) + (two ?? 0) * Math.min(1, 2 * x);
		mixer.masterLevel = [left, left * (0.94 + 0.05 * Math.sin(clock * 3.1))];
	};

	/** A new song keeps the deck's tempo, key lock and mixer settings, as on the hardware. */
	const load = (deck: DeckId, song: SimSong) => {
		const sim = decks[deckIndex(deck)];
		const kept = sim.snapshot;
		sim.song = song;
		sim.loopIn = null;
		sim.held = null;
		sim.touched = false;
		sim.snapshot = {
			...emptySnapshot(),
			loaded: true,
			length: song.length,
			position: song.cuePoint,
			cuePoint: song.cuePoint,
			bpm: song.bpm === null ? null : song.bpm * kept.speed,
			speed: kept.speed,
			tempo: kept.tempo,
			hotCues: PADS.map((pad) => song.hotCues[pad] ?? null),
			keyLock: kept.keyLock,
			headphoneCue: kept.headphoneCue,
			trim: kept.trim,
			fader: kept.fader,
			filter: kept.filter,
			equaliser: kept.equaliser,
		};
	};

	const report = ({ snapshot, touched }: SimDeck): DeckSnapshot => ({
		...structuredClone(snapshot),
		moving: snapshot.playing && !touched ? snapshot.speed : 0,
		scratching: touched,
	});

	const state = (): PerformState => ({
		decks: [report(decks[0]), report(decks[1])],
		crossfader: mixer.crossfader,
		masterLevel: [...mixer.masterLevel],
		effect: { ...mixer.effect },
		tracks: [decks[0].song?.trackId ?? null, decks[1].song?.trackId ?? null],
		controller: plugged.controller,
		output: outputFor(choice, plugged.outputs),
		hotCuesKept,
		hotCuesNotKept: null,
	});

	return {
		state,
		running: () => running,
		start: (output = AUTOMATIC_OUTPUT) => {
			running = true;
			choice = output;
			return state();
		},
		outputs: () => plugged.outputs,
		setOutput: (output) => {
			if (!running) {
				throw new Error("Performance mode is not on.");
			}
			choice = output;
			return state();
		},
		// Stopped, time stands still; the decks keep their songs and places for the next start.
		stop: () => {
			running = false;
		},
		apply,
		load,
		advance,
		setHardware: (next) => {
			plugged = { ...plugged, ...next };
		},
	};
}

/**
 * Two songs playing mid-set, as `perform-set` opens: deck one in a four-beat loop with its bass
 * cut, deck two synced to it with the filter open a little and the echo on it, the crossfader a
 * little toward deck one.
 */
export function playingSet(perform: PerformSimulator, first: SimSong, second: SimSong): void {
	const at = (position: number) => toControlPosition(position);
	perform.load("one", first);
	perform.load("two", second);
	const controls: Control[] = [
		{ kind: "seek", deck: "one", position: Math.min(first.length * 0.3, 70) },
		{ kind: "hotCue", deck: "one", pad: 4, button: "pressed" },
		{ kind: "play", deck: "one" },
		{ kind: "beatLoop", deck: "one", beats: 4 },
		{ kind: "equaliser", deck: "one", band: "low", position: at(0.32) },
		{ kind: "equaliser", deck: "one", band: "high", position: at(0.58) },
		{ kind: "trim", deck: "one", position: at(0.55) },
		{ kind: "seek", deck: "two", position: Math.min(second.length * 0.45, 110) },
		{ kind: "hotCue", deck: "two", pad: 5, button: "pressed" },
		{ kind: "play", deck: "two" },
		{ kind: "sync", deck: "two" },
		{ kind: "channelFader", deck: "two", position: at(0.82) },
		{ kind: "filter", deck: "two", position: at(0.62) },
		{ kind: "equaliser", deck: "two", band: "mid", position: at(0.44) },
		{ kind: "headphoneCue", deck: "two" },
		{ kind: "crossfader", position: at(0.38) },
		{ kind: "effectChannel", channel: "two" },
		{ kind: "effectBeats", steps: -1 },
		{ kind: "effectDepth", position: at(0.42) },
		{ kind: "effectToggle" },
	];
	for (const control of controls) {
		perform.apply(control);
	}
	perform.advance(0.5);
}
