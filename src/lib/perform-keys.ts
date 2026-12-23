import { type Control, type DeckId, type PerformState, toControlPosition } from "#/lib/api.ts";
import { BEAT_JUMP, deckIndex } from "#/lib/perform.ts";
import { type PerformDeckAction, performDeckShortcut, type ShortcutId } from "#/lib/shortcuts.ts";

/** What the performance page's keys do to the decks and the crossfader. */

/** What a key sends as it goes down, and as it comes up. */
export interface KeyPlay {
	press: Control;
	release?: Control;
	/** Sent again and again while the key is held. */
	repeats?: true;
}

/** The loop the loop key makes. */
const KEY_LOOP_BEATS = 4;
/** How far one press of a nudge key turns the side of the jog wheel: 8 ms of a playing song. */
const NUDGE_TICKS = 24;
const CROSSFADE_STEP = 0.05;

const PADS_OF = { PadA: 0, PadB: 1, PadC: 2, PadD: 3 } as const;
const CLEARS_OF = { ClearA: 0, ClearB: 1, ClearC: 2, ClearD: 3 } as const;

function deckPlay(
	deck: DeckId,
	action: PerformDeckAction,
	{ decks }: PerformState,
): KeyPlay | null {
	const { loaded, bpm, loopRegion } = decks[deckIndex(deck)];
	if (action === "Headphones") {
		return { press: { kind: "headphoneCue", deck } };
	}
	if (!loaded) {
		return null;
	}
	switch (action) {
		case "Cue":
			return {
				press: { kind: "cue", deck, button: "pressed" },
				release: { kind: "cue", deck, button: "released" },
			};
		case "Play":
			return { press: { kind: "play", deck } };
		case "Sync":
			return { press: { kind: "sync", deck } };
		case "KeyLock":
			return { press: { kind: "keyLock", deck } };
		case "Loop":
			if (loopRegion?.active) {
				return { press: { kind: "loopToggle", deck } };
			}
			return bpm === null ? null : { press: { kind: "beatLoop", deck, beats: KEY_LOOP_BEATS } };
		case "LoopHalve":
			return { press: { kind: "loopHalve", deck } };
		case "LoopDouble":
			return { press: { kind: "loopDouble", deck } };
		case "JumpBack":
			return { press: { kind: "beatJump", deck, beats: -BEAT_JUMP }, repeats: true };
		case "JumpOn":
			return { press: { kind: "beatJump", deck, beats: BEAT_JUMP }, repeats: true };
		case "NudgeBack":
			return {
				press: { kind: "jogTurn", deck, surface: "side", ticks: -NUDGE_TICKS },
				repeats: true,
			};
		case "NudgeOn":
			return {
				press: { kind: "jogTurn", deck, surface: "side", ticks: NUDGE_TICKS },
				repeats: true,
			};
		case "PadA":
		case "PadB":
		case "PadC":
		case "PadD":
			return {
				press: { kind: "hotCue", deck, pad: PADS_OF[action], button: "pressed" },
				release: { kind: "hotCue", deck, pad: PADS_OF[action], button: "released" },
			};
		default:
			return { press: { kind: "clearHotCue", deck, pad: CLEARS_OF[action] } };
	}
}

/** What the key of `id` plays with the decks as they stand; null when it has nothing to do. */
export function keyPlay(id: ShortcutId, state: PerformState): KeyPlay | null {
	const onDeck = performDeckShortcut(id);
	if (onDeck !== null) {
		return deckPlay(onDeck.deck, onDeck.action, state);
	}
	const crossfade = (to: number): KeyPlay => ({
		press: { kind: "crossfader", position: toControlPosition(to) },
		repeats: true,
	});
	switch (id) {
		case "crossfadeOne":
			return crossfade(state.crossfader - CROSSFADE_STEP);
		case "crossfadeTwo":
			return crossfade(state.crossfader + CROSSFADE_STEP);
		case "crossfadeCentre":
			return crossfade(0.5);
		default:
			return null;
	}
}
