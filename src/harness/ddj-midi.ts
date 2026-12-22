import {
	type Beats,
	type Browse,
	type ButtonHalf,
	type Control,
	type ControlPosition,
	DECKS,
	type DeckId,
	type DeckSnapshot,
	type EffectChannel,
	PADS,
	type Pad,
	type PerformState,
	toControlPosition,
} from "#/lib/api.ts";
import { activeLoopBeats, deckIndex } from "#/lib/perform.ts";

/**
 * The Pioneer DDJ-400 and DDJ-FLX4 as the app's Rust reads them (`perform/midi/pioneer.rs`),
 * here for the website's demo: a real controller plugged into the visitor's computer plays the
 * made-up engine through the browser's MIDI. What each message means and which lights are lit
 * must be the same in both, so both are held to `ddj-cases.json`.
 */

export type DdjModel = "ddj400" | "ddjFlx4";

/** The name each controller's MIDI ports and sound card carry, and the one shown. */
export const DDJ_NAMES: Record<DdjModel, string> = { ddj400: "DDJ-400", ddjFlx4: "DDJ-FLX4" };
export const DDJ_MODELS: readonly DdjModel[] = ["ddj400", "ddjFlx4"];

/** The controller a port belongs to. Systems add to the name, so it only has to be in there. */
export function modelOfPort(portName: string): DdjModel | null {
	const name = portName.toUpperCase();
	return DDJ_MODELS.find((model) => name.includes(DDJ_NAMES[model])) ?? null;
}

/** A MIDI message of three bytes: a button, a knob or a light. */
export type ShortMessage = readonly [status: number, data1: number, data2: number];

/** Asks a DDJ-400 where its knobs and faders stand; it answers with one message for each. */
const DDJ400_ASK_POSITIONS = [
	0xf0, 0x00, 0x40, 0x05, 0x00, 0x00, 0x02, 0x06, 0x00, 0x03, 0x01, 0xf7,
];
/** A DDJ-FLX4 stops sending after a while without hearing this; it also asks for the positions. */
const FLX4_KEEP_ALIVE = [0xf0, 0x00, 0x40, 0x05, 0x00, 0x00, 0x04, 0x05, 0x00, 0x50, 0x02, 0xf7];

/** Sent once the page listens to the controller. */
export function greeting(model: DdjModel): readonly number[] {
	return model === "ddj400" ? DDJ400_ASK_POSITIONS : FLX4_KEEP_ALIVE;
}

/** How often the greeting has to be sent again for the controller to stay awake. */
export function keepAliveMs(model: DdjModel): number | null {
	return model === "ddj400" ? null : 200;
}

/** What a controller's message asks for: something of the decks and mixer, or of the song list. */
export type DdjAction = { control: Control } | { browse: Browse };

const control = (asked: Control): DdjAction => ({ control: asked });
const browse = (asked: Browse): DdjAction => ({ browse: asked });

/** What a pressed button sends and what lights a light. */
const ON = 0x7f;
const OFF = 0x00;

/** MIDI channels, counted from 0, as the controller groups its messages. */
const DECK_CHANNELS = [0, 1] as const;
const EFFECT_CHANNEL = 4;
/** Where the DDJ-FLX4 sends what its effect does on deck two. */
const FLX4_EFFECT_TWO_CHANNEL = 5;
const BROWSER_CHANNEL = 6;
const MIXER_CHANNEL = 6;
/** The pads of each deck, and the same pads with SHIFT held. */
const PAD_CHANNELS = [7, 9] as const;
const SHIFTED_PAD_CHANNELS = [8, 10] as const;
/** The lights that play a deck's "song loaded" animation. */
const LOADED_CHANNEL = 15;

const NOTE_OFF = 0x80;
const NOTE_ON = 0x90;
const CONTROL_CHANGE = 0xb0;

/** Notes of a deck's buttons, the same on both decks. */
const DECK_BUTTON = {
	play: 0x0b,
	cue: 0x0c,
	loopIn: 0x10,
	loopOut: 0x11,
	jogTouch: 0x36,
	shiftCallRight: 0x3d,
	shiftCallLeft: 0x3e,
	shiftPlay: 0x47,
	shiftCue: 0x48,
	shiftLoopIn: 0x4c,
	reloop: 0x4d,
	shiftLoopOut: 0x4e,
	shiftReloop: 0x50,
	callLeft: 0x51,
	callRight: 0x53,
	headphoneCue: 0x54,
	sync: 0x58,
	shiftSync: 0x60,
	shiftJogTouch: 0x67,
} as const;

/**
 * Control numbers of a deck's knobs and sliders; the 14-bit ones send their low half on the
 * number plus `LOW_HALF`.
 */
const DECK_KNOB = {
	tempo: 0x00,
	levelLights: 0x02,
	trim: 0x04,
	eqHigh: 0x07,
	eqMid: 0x0b,
	eqLow: 0x0f,
	fader: 0x13,
	jogSide: 0x21,
	/** The top of the platter, turned with a hand on it. */
	jogTop: 0x22,
	/** The top of the platter with the controller's own vinyl mode off: it nudges. */
	jogTopWithoutVinyl: 0x23,
} as const;

const MIXER_KNOB = { filters: [0x17, 0x18], crossfader: 0x1f, browse: 0x40, shiftBrowse: 0x64 };
const BROWSER_BUTTON = { press: 0x41, shiftPress: 0x42, loads: [0x46, 0x47] };

/**
 * The effect's buttons. The channel switch: on the DDJ-400 each position sends its own note when
 * it is reached; on the DDJ-FLX4 `toOne` and `toTwo` say on or off for their deck.
 */
const EFFECT_BUTTON = {
	toOne: 0x10,
	toTwo: 0x11,
	toMaster: 0x14,
	shiftOnOff: 0x43,
	onOff: 0x47,
	beatLeft: 0x4a,
	beatRight: 0x4b,
} as const;

/** The BEAT FX LEVEL/DEPTH knob, which sends seven bits. */
const EFFECT_DEPTH = 0x02;

/** The first note of the pads in each pad mode; pad n sends that note plus n. */
const HOT_CUE_PADS = 0x00;
const BEAT_JUMP_PADS = 0x20;
const BEAT_LOOP_PADS = 0x60;

const BEAT_JUMP_SIZES: readonly Beats[] = [-1, 1, -2, 2, -4, 4, -8, 8];
const BEAT_LOOP_SIZES: readonly Beats[] = [0.25, 0.5, 1, 2, 4, 8, 16, 32];
/** SHIFT with CUE/LOOP CALL jumps this far, as Mixxx does. */
const QUICK_JUMP: Beats = 32;
/** SHIFT with LOOP IN: the 4-beat loop the button is labelled with. */
const SHIFT_LOOP_IN_BEATS: Beats = 4;

/** Where a relative knob stands still: more is forwards, less backwards. */
const RELATIVE_CENTRE = 0x40;
/** The control numbers from here on carry the low half of the one `LOW_HALF` below. */
const LOW_HALF = 0x20;
const FOURTEEN_BIT_CENTRE = 0x2000;
const FOURTEEN_BIT_MOST = 0x3fff;

/**
 * A 14-bit value made into a place between the ends, with the controller's centre exactly at
 * the middle so a knob at its centre detent leaves the sound as it is.
 */
function positionOf(high: number, low: number): ControlPosition {
	const value = (high << 7) | low;
	const half =
		value <= FOURTEEN_BIT_CENTRE
			? value / FOURTEEN_BIT_CENTRE
			: 1 + (value - FOURTEEN_BIT_CENTRE) / (FOURTEEN_BIT_MOST - FOURTEEN_BIT_CENTRE);
	return toControlPosition(half / 2);
}

const buttonOf = (value: number): ButtonHalf => (value === OFF ? "released" : "pressed");

/** How far a relative knob (jog wheel) moved: forwards above the centre. */
function ticksOf(value: number): number | null {
	const ticks = value - RELATIVE_CENTRE;
	return ticks === 0 ? null : ticks;
}

/** How far the browse knob moved: 1 to 63 steps down the list, 127 to 65 one to 63 up. */
function browseStepsOf(value: number): number | null {
	if (value === 0) {
		return null;
	}
	return value <= 0x3f ? value : value - 0x80;
}

const deckOf = (channel: number, channels: readonly [number, number]): DeckId | null =>
	DECKS.find((deck) => channels[deckIndex(deck)] === channel) ?? null;

/** The pad `note` is, counted from `first`, in the pad mode whose pads start there. */
const padFrom = (note: number, first: number): Pad | null =>
	PADS.find((pad) => pad === note - first) ?? null;

function deckButton(deck: DeckId, note: number, button: ButtonHalf): Control | null {
	// These follow the button down and up; the rest act once, when pressed.
	if (note === DECK_BUTTON.cue) {
		return { kind: "cue", deck, button };
	}
	if (note === DECK_BUTTON.jogTouch || note === DECK_BUTTON.shiftJogTouch) {
		return { kind: "jogTouch", deck, button };
	}
	if (button === "released") {
		return null;
	}
	switch (note) {
		case DECK_BUTTON.play:
			return { kind: "play", deck };
		case DECK_BUTTON.shiftCue:
			return { kind: "seek", deck, position: 0 };
		case DECK_BUTTON.loopIn:
			return { kind: "loopIn", deck };
		case DECK_BUTTON.loopOut:
			return { kind: "loopOut", deck };
		case DECK_BUTTON.shiftLoopIn:
			return { kind: "beatLoop", deck, beats: SHIFT_LOOP_IN_BEATS };
		case DECK_BUTTON.reloop:
			return { kind: "loopToggle", deck };
		case DECK_BUTTON.callLeft:
			return { kind: "loopHalve", deck };
		case DECK_BUTTON.callRight:
			return { kind: "loopDouble", deck };
		case DECK_BUTTON.shiftCallLeft:
			return { kind: "beatJump", deck, beats: -QUICK_JUMP };
		case DECK_BUTTON.shiftCallRight:
			return { kind: "beatJump", deck, beats: QUICK_JUMP };
		case DECK_BUTTON.headphoneCue:
			return { kind: "headphoneCue", deck };
		case DECK_BUTTON.sync:
			return { kind: "sync", deck };
		case DECK_BUTTON.shiftSync:
			return { kind: "keyLock", deck };
		default:
			return null;
	}
}

function padButton(deck: DeckId, note: number, button: ButtonHalf): Control | null {
	const hotCue = padFrom(note, HOT_CUE_PADS);
	if (hotCue !== null) {
		return { kind: "hotCue", deck, pad: hotCue, button };
	}
	if (button === "released") {
		return null;
	}
	const jump = padFrom(note, BEAT_JUMP_PADS);
	if (jump !== null) {
		return { kind: "beatJump", deck, beats: BEAT_JUMP_SIZES[jump] ?? 0 };
	}
	const loop = padFrom(note, BEAT_LOOP_PADS);
	return loop === null ? null : { kind: "beatLoop", deck, beats: BEAT_LOOP_SIZES[loop] ?? 1 };
}

function shiftedPadButton(deck: DeckId, note: number, button: ButtonHalf): Control | null {
	const pad = padFrom(note, HOT_CUE_PADS);
	return button === "released" || pad === null ? null : { kind: "clearHotCue", deck, pad };
}

function browserButton(note: number, button: ButtonHalf): Browse | null {
	if (button === "released") {
		return null;
	}
	const deck = DECKS.find((candidate) => BROWSER_BUTTON.loads[deckIndex(candidate)] === note);
	if (deck !== undefined) {
		return { kind: "load", deck };
	}
	return note === BROWSER_BUTTON.press || note === BROWSER_BUTTON.shiftPress
		? { kind: "press" }
		: null;
}

/** What each of the effect's buttons asks for when pressed, by its note. */
const EFFECT_PRESSES: Record<number, Control> = {
	[EFFECT_BUTTON.onOff]: { kind: "effectToggle" },
	[EFFECT_BUTTON.beatLeft]: { kind: "effectBeats", steps: -1 },
	[EFFECT_BUTTON.beatRight]: { kind: "effectBeats", steps: 1 },
	[EFFECT_BUTTON.toOne]: { kind: "effectChannel", channel: "one" },
	[EFFECT_BUTTON.toTwo]: { kind: "effectChannel", channel: "two" },
	[EFFECT_BUTTON.toMaster]: { kind: "effectChannel", channel: "master" },
};

/** The message each half of the DDJ-FLX4's effect channel switch sends, on or off. */
const FLX4_EFFECT_SWITCH: readonly { channel: number; note: number; deck: DeckId }[] = [
	{ channel: EFFECT_CHANNEL, note: EFFECT_BUTTON.toOne, deck: "one" },
	{ channel: FLX4_EFFECT_TWO_CHANNEL, note: EFFECT_BUTTON.toTwo, deck: "two" },
];

/** The effect's channel by whether that switch is on for deck one and for deck two; off for both, none. */
const FLX4_EFFECT_CHANNELS: Record<string, EffectChannel> = {
	"true,true": "master",
	"true,false": "one",
	"false,true": "two",
};

type ReadDeckButton = (deck: DeckId, note: number, button: ButtonHalf) => Control | null;

/** The channels a deck's buttons and pads come on, and what reads each. */
const DECK_BUTTON_READERS: readonly (readonly [readonly [number, number], ReadDeckButton])[] = [
	[DECK_CHANNELS, deckButton],
	[PAD_CHANNELS, padButton],
	[SHIFTED_PAD_CHANNELS, shiftedPadButton],
];

const controlOrNothing = (asked: Control | null) => (asked === null ? null : control(asked));

/** A status byte has its top bit set and the two data bytes do not; system messages are longer. */
function parse(bytes: ArrayLike<number>): ShortMessage | null {
	if (bytes.length !== 3) {
		return null;
	}
	const [status = 0, data1 = 0, data2 = 0] = [bytes[0], bytes[1], bytes[2]];
	const isChannelStatus = status >= 0x80 && status < 0xf0;
	return isChannelStatus && data1 < 0x80 && data2 < 0x80 ? [status, data1, data2] : null;
}

/** Reads one controller's messages. */
export interface DdjMapping {
	/**
	 * What a message from the controller asks for; nothing for messages it does not know, half a
	 * 14-bit knob, and buttons let go that do nothing.
	 */
	read: (bytes: ArrayLike<number>) => DdjAction | null;
}

/**
 * A mapping that has heard nothing yet. It keeps the first halves of the controller's 14-bit
 * knobs, and on the DDJ-FLX4 which decks its effect channel switch is on.
 */
export function createDdjMapping(model: DdjModel): DdjMapping {
	/** The high seven bits of each 14-bit knob, by MIDI channel and control number. */
	const highHalves = Array.from({ length: 16 }, () => new Uint8Array(LOW_HALF));
	const flx4EffectOn: [boolean, boolean] = [false, false];

	/** The whole 14-bit value of the knob whose low half is `lowNumber`. */
	const fourteenBits = (channel: number, lowNumber: number, low: number) =>
		positionOf(highHalves[channel]?.[lowNumber - LOW_HALF] ?? 0, low);

	/**
	 * The DDJ-FLX4's switch says on or off for each deck, one message each, so moving it from one
	 * deck to the other passes through neither; nothing is sent for that.
	 */
	const flx4EffectSwitch = (channel: number, note: number, value: number): Control | null => {
		const sent = FLX4_EFFECT_SWITCH.find((half) => half.channel === channel && half.note === note);
		if (sent === undefined) {
			return null;
		}
		flx4EffectOn[deckIndex(sent.deck)] = value !== OFF;
		const to = FLX4_EFFECT_CHANNELS[String(flx4EffectOn)];
		return to === undefined ? null : { kind: "effectChannel", channel: to };
	};

	const effectButton = (channel: number, note: number, value: number): Control | null => {
		const isSwitch = note === EFFECT_BUTTON.toOne || note === EFFECT_BUTTON.toTwo;
		if (model === "ddjFlx4" && isSwitch) {
			return flx4EffectSwitch(channel, note, value);
		}
		const elsewhere = channel !== EFFECT_CHANNEL && note !== EFFECT_BUTTON.onOff;
		return buttonOf(value) === "released" || elsewhere ? null : (EFFECT_PRESSES[note] ?? null);
	};

	const readButton = (channel: number, note: number, value: number): DdjAction | null => {
		const button = buttonOf(value);
		for (const [channels, read] of DECK_BUTTON_READERS) {
			const deck = deckOf(channel, channels);
			if (deck !== null) {
				return controlOrNothing(read(deck, note, button));
			}
		}
		if (channel === EFFECT_CHANNEL || channel === FLX4_EFFECT_TWO_CHANNEL) {
			return controlOrNothing(effectButton(channel, note, value));
		}
		const asked = channel === BROWSER_CHANNEL ? browserButton(note, button) : null;
		return asked === null ? null : browse(asked);
	};

	const deckKnob = (deck: DeckId, number: number, value: number): Control | null => {
		const position = fourteenBits(DECK_CHANNELS[deckIndex(deck)], number, value);
		const jog = (surface: "top" | "side"): Control | null => {
			const ticks = ticksOf(value);
			return ticks === null ? null : { kind: "jogTurn", deck, surface, ticks };
		};
		switch (number - LOW_HALF) {
			case DECK_KNOB.tempo:
				return { kind: "tempo", deck, position };
			case DECK_KNOB.trim:
				return { kind: "trim", deck, position };
			case DECK_KNOB.eqHigh:
				return { kind: "equaliser", deck, band: "high", position };
			case DECK_KNOB.eqMid:
				return { kind: "equaliser", deck, band: "mid", position };
			case DECK_KNOB.eqLow:
				return { kind: "equaliser", deck, band: "low", position };
			case DECK_KNOB.fader:
				return { kind: "channelFader", deck, position };
			default:
				break;
		}
		if (number === DECK_KNOB.jogTop) {
			return jog("top");
		}
		return number === DECK_KNOB.jogSide || number === DECK_KNOB.jogTopWithoutVinyl
			? jog("side")
			: null;
	};

	const mixerKnob = (number: number, value: number): DdjAction | null => {
		const lowHalfOf = number - LOW_HALF;
		if (lowHalfOf === MIXER_KNOB.crossfader) {
			return control({
				kind: "crossfader",
				position: fourteenBits(MIXER_CHANNEL, number, value),
			});
		}
		const deck = DECKS.find((candidate) => MIXER_KNOB.filters[deckIndex(candidate)] === lowHalfOf);
		if (deck !== undefined) {
			return control({
				kind: "filter",
				deck,
				position: fourteenBits(MIXER_CHANNEL, number, value),
			});
		}
		if (number !== MIXER_KNOB.browse && number !== MIXER_KNOB.shiftBrowse) {
			return null;
		}
		const steps = browseStepsOf(value);
		return steps === null
			? null
			: browse({ kind: "turn", steps, fast: number === MIXER_KNOB.shiftBrowse });
	};

	/** The first half of a 14-bit knob, kept for its second; the effect depth knob sends only it. */
	const readHighHalf = (channel: number, number: number, value: number): DdjAction | null => {
		const halves = highHalves[channel];
		if (halves !== undefined) {
			halves[number] = value;
		}
		return channel === EFFECT_CHANNEL && number === EFFECT_DEPTH
			? control({ kind: "effectDepth", position: toControlPosition(value / ON) })
			: null;
	};

	const readKnob = (channel: number, number: number, value: number): DdjAction | null => {
		if (number < LOW_HALF) {
			return readHighHalf(channel, number, value);
		}
		const deck = deckOf(channel, DECK_CHANNELS);
		if (deck !== null) {
			return controlOrNothing(deckKnob(deck, number, value));
		}
		return channel === MIXER_CHANNEL ? mixerKnob(number, value) : null;
	};

	return {
		read: (bytes) => {
			const message = parse(bytes);
			if (message === null) {
				return null;
			}
			const [status, data1, data2] = message;
			const channel = status & 0x0f;
			switch (status & 0xf0) {
				case NOTE_OFF:
					return readButton(channel, data1, OFF);
				case NOTE_ON:
					return readButton(channel, data1, data2);
				case CONTROL_CHANGE:
					return readKnob(channel, data1, data2);
				default:
					return null;
			}
		},
	};
}

const light = (channel: number, note: number, lit: boolean): ShortMessage => [
	NOTE_ON | channel,
	note,
	lit ? ON : OFF,
];

/**
 * The level lights of a channel: Mixxx sends its meter times 150, so they top out a little
 * before the loudest a file can be.
 */
const levelLights = (level: number) => Math.min(ON, Math.max(0, Math.round(level * 150)));

/** A stopped deck this close to its cue point stands on it, and CUE is lit. */
const ON_CUE_POINT = 0.01;

function deckLights(deck: DeckId, snapshot: DeckSnapshot): ShortMessage[] {
	const index = deckIndex(deck);
	const buttons = DECK_CHANNELS[index];
	const onCuePoint =
		snapshot.loaded &&
		!snapshot.playing &&
		Math.abs(snapshot.position - snapshot.cuePoint) < ON_CUE_POINT;
	const hasLoop = snapshot.loopRegion !== null;
	const inLoop = snapshot.loopRegion?.active === true;
	const lights: ShortMessage[] = [
		light(buttons, DECK_BUTTON.play, snapshot.playing),
		light(buttons, DECK_BUTTON.shiftPlay, snapshot.playing),
		light(buttons, DECK_BUTTON.cue, onCuePoint),
		light(buttons, DECK_BUTTON.shiftCue, onCuePoint),
		light(buttons, DECK_BUTTON.sync, snapshot.sync),
		light(buttons, DECK_BUTTON.headphoneCue, snapshot.headphoneCue),
		light(buttons, DECK_BUTTON.loopIn, hasLoop),
		light(buttons, DECK_BUTTON.shiftLoopIn, hasLoop),
		light(buttons, DECK_BUTTON.loopOut, hasLoop),
		light(buttons, DECK_BUTTON.shiftLoopOut, hasLoop),
		light(buttons, DECK_BUTTON.reloop, inLoop),
		light(buttons, DECK_BUTTON.shiftReloop, inLoop),
	];
	const loopBeats = activeLoopBeats(snapshot);
	for (const pads of [PAD_CHANNELS[index], SHIFTED_PAD_CHANNELS[index]]) {
		for (const pad of PADS) {
			lights.push(light(pads, HOT_CUE_PADS + pad, (snapshot.hotCues[pad] ?? null) !== null));
		}
		BEAT_LOOP_SIZES.forEach((size, pad) => {
			const lit = loopBeats !== null && Math.abs(loopBeats - size) < size / 100;
			lights.push(light(pads, BEAT_LOOP_PADS + pad, lit));
		});
	}
	lights.push([CONTROL_CHANGE | buttons, DECK_KNOB.levelLights, levelLights(snapshot.level)]);
	lights.push(light(LOADED_CHANNEL, index, snapshot.loaded));
	return lights;
}

/** What the lights go by: the decks and whether the effect is on. */
export type LitBy = Pick<PerformState, "decks"> & { effect: Pick<PerformState["effect"], "on"> };

/** Every light, always in the same order, so two moments can be compared light by light. */
export function ddjLights(state: LitBy): ShortMessage[] {
	return [
		...DECKS.flatMap((deck) => deckLights(deck, state.decks[deckIndex(deck)])),
		light(EFFECT_CHANNEL, EFFECT_BUTTON.onOff, state.effect.on),
		light(EFFECT_CHANNEL, EFFECT_BUTTON.shiftOnOff, state.effect.on),
	];
}

/**
 * The lights that changed between two moments; all of them when there was no moment before, as
 * when the controller was just plugged in.
 */
export function lightChanges(before: LitBy | null, after: LitBy): ShortMessage[] {
	const now = ddjLights(after);
	if (before === null) {
		return now;
	}
	const then = ddjLights(before);
	return now.filter((message, at) => message[2] !== then[at]?.[2]);
}
