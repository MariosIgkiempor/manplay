import {
	AUTOMATIC_OUTPUT,
	type Beats,
	type Control,
	DECKS,
	type DeckId,
	type DeckSnapshot,
	type OutputChoice,
	outputChoiceSchema,
	PADS,
	type PerformState,
	performStart,
	type SongSeconds,
} from "#/lib/api.ts";
import { type Cue, defaultColor, START_COLOR } from "#/lib/cues.ts";
import { browseKey } from "#/lib/perform-browse.ts";
import type { SongHand } from "#/lib/use-scrub.ts";
import { isPlayerPress, isShortcut, shortcutFor } from "#/lib/use-shortcuts.ts";
import { loadStoredValue } from "#/lib/use-stored-preference.ts";

/**
 * The performance page's rules that need no screen: which deck may take a song, where a deck's
 * playhead is between two of the engine's reports, and how its figures read.
 */

type Milliseconds = number;

export const deckIndex = (deck: DeckId): 0 | 1 => (deck === "one" ? 0 : 1);
export const deckNumber = (deck: DeckId): 1 | 2 => (deck === "one" ? 1 : 2);

/** Where Load lock is remembered on this device. */
export const LOAD_LOCK_KEY = "manplay.perform.loadLock";

/** Where the output the decks play on is remembered on this device. */
export const OUTPUT_KEY = "manplay.perform.output";

/** The output chosen on this device; Automatic when none was, or what is kept is not a choice. */
export function storedOutput(): OutputChoice {
	return loadStoredValue(OUTPUT_KEY, outputChoiceSchema, AUTOMATIC_OUTPUT);
}

/** Starts the decks on the output chosen on this device. */
export function startPerforming(): Promise<PerformState> {
	return performStart(storedOutput());
}

/**
 * How near an end a fader counts as at that end: a controller's fader reads 0 or 1 only when it
 * is pushed hard against its stop, and a hand leaves it a hair short.
 */
const AT_THE_END = 0.01;

/** Whether `deck` is heard on the master now: playing, its fader up, the crossfader not all the way over. */
export function audibleOnMaster(state: PerformState, deck: DeckId): boolean {
	const snapshot = state.decks[deckIndex(deck)];
	const crossfadedAway =
		deck === "one" ? state.crossfader >= 1 - AT_THE_END : state.crossfader <= AT_THE_END;
	return snapshot.playing && snapshot.fader > AT_THE_END && !crossfadedAway;
}

/**
 * The song the room hears, which the song list's matching goes by: the first deck's that is on
 * the master, else the first that plays (cued in the headphones, say); null when nothing plays.
 */
export function heardSong(state: PerformState): number | null {
	const heard =
		DECKS.find((candidate) => audibleOnMaster(state, candidate)) ??
		DECKS.find((candidate) => state.decks[deckIndex(candidate)].playing);
	return heard === undefined ? null : (state.tracks[deckIndex(heard)] ?? null);
}

/** Whether a song may go on `deck`: with Load lock on, never onto the deck the room is hearing. */
export function canLoad(state: PerformState, deck: DeckId, lockOn: boolean): boolean {
	return !(lockOn && audibleOnMaster(state, deck));
}

/**
 * The deck a song goes on when none was named (a double-click): the first one stopped, else the
 * first Load lock lets through, else deck one, which refuses it.
 */
export function deckForLoad(state: PerformState, lockOn: boolean): DeckId {
	return (
		DECKS.find((deck) => !state.decks[deckIndex(deck)].playing) ??
		DECKS.find((deck) => canLoad(state, deck, lockOn)) ??
		"one"
	);
}

/** A deck's report as it arrived, and when: what its playhead runs on until the next one. */
export interface DeckSample {
	deck: DeckSnapshot;
	/** `performance.now()` when the report arrived. */
	at: Milliseconds;
}

/**
 * How long the playhead runs on from the last report before it waits for the next. The engine
 * reports about thirty times a second; a playhead that ran on much longer than a few missed
 * reports would show a place the song is not at.
 */
const RUN_ON_LIMIT: Milliseconds = 500;

/**
 * Where a deck's playhead is at `now`: the last report's place, moved on as fast as the song was
 * moving, round an active loop it plays in, and never past either end of the song.
 */
export function deckTimeAt(sample: DeckSample, now: Milliseconds): SongSeconds {
	const { deck, at } = sample;
	const ran = (Math.min(RUN_ON_LIMIT, Math.max(0, now - at)) / 1000) * deck.moving;
	let time = deck.position + ran;
	const loop = deck.loopRegion;
	const looping =
		!deck.scratching && loop?.active === true && loop.end > loop.start && deck.position < loop.end;
	if (looping && time >= loop.end) {
		time = loop.start + ((time - loop.start) % (loop.end - loop.start));
	}
	return Math.min(deck.length, Math.max(0, time));
}

/** The tempo slider's change of speed as a DJ reads it: "+2.4%", "−6.0%", "0.0%". */
export function tempoPercent(speed: number): string {
	const percent = Math.round((speed - 1) * 1000) / 10;
	if (percent === 0) {
		return "0.0%";
	}
	return `${percent > 0 ? "+" : "−"}${Math.abs(percent).toFixed(1)}%`;
}

/** A length in beats as the deck labels it: "1/8", "1/2", "4". */
export function beatsLabel(beats: Beats): string {
	if (beats >= 1) {
		return String(Math.round(beats));
	}
	return `1/${Math.round(1 / beats)}`;
}

/**
 * How many beats the deck's active loop holds, null without one or without a beat grid. The loop
 * is in song seconds, so it is counted at the song's own tempo, not the tempo it plays at.
 */
export function activeLoopBeats(deck: DeckSnapshot): Beats | null {
	if (!(deck.loopRegion?.active && deck.bpm !== null && deck.speed > 0)) {
		return null;
	}
	const songBpm = deck.bpm / deck.speed;
	return ((deck.loopRegion.end - deck.loopRegion.start) * songBpm) / 60;
}

/** The beat loops a deck offers, as the DDJ-400's pads in beat loop mode. */
export const BEAT_LOOPS: readonly Beats[] = [1, 2, 4, 8, 16];

/** How far the beat jump buttons move. */
export const BEAT_JUMP: Beats = 4;

/**
 * The deck's cues to draw on its waveforms: the engine's hot cues in the colours and names the
 * library keeps for them, and the cue point as the main cue.
 */
export function deckCues(
	deck: { hotCues: readonly (SongSeconds | null)[]; cuePoint: SongSeconds },
	library: readonly Cue[],
): Cue[] {
	const hot = PADS.flatMap((pad): Cue[] => {
		const start = deck.hotCues[pad];
		if (start === null || start === undefined) {
			return [];
		}
		const known = library.find((cue) => cue.slot === pad);
		return [
			{
				slot: pad,
				start,
				name: known?.name ?? "",
				color: known?.color || defaultColor(pad),
				main: false,
			},
		];
	});
	return [...hot, { slot: null, start: deck.cuePoint, name: "", color: START_COLOR, main: true }];
}

/**
 * Whether a key press is one of the normal player's keys (`isPlayerPress`) or tagging while
 * listening's, which would start the player under the decks while Perform is open.
 */
export function startsThePlayer(e: KeyboardEvent): boolean {
	// The page's own keys for its decks and its song list go on to them.
	if (shortcutFor(e, "perform") !== null || browseKey(e) !== null) {
		return false;
	}
	return isPlayerPress(e) || isShortcut(e, "taggingNext") || isShortcut(e, "taggingPrev");
}

/** How much of a song passes for a tick of the jog wheel's top (`perform/jog.rs`). */
const SECONDS_PER_JOG_TICK: SongSeconds = 1.8 / 720;

/** A hand on a deck's record, which moves it as the top of the jog wheel does, and is heard. */
export function recordHand(deck: DeckId, send: (control: Control) => void): SongHand {
	let at: SongSeconds = 0;
	return {
		hold: (from) => {
			at = from;
			send({ kind: "jogTouch", deck, button: "pressed" });
		},
		moveTo: (seconds) => {
			const ticks = Math.round((seconds - at) / SECONDS_PER_JOG_TICK);
			if (ticks !== 0) {
				at += ticks * SECONDS_PER_JOG_TICK;
				send({ kind: "jogTurn", deck, surface: "top", ticks });
			}
		},
		letGo: () => send({ kind: "jogTouch", deck, button: "released" }),
	};
}
