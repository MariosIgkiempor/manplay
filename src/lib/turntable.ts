import { SPIN_MS } from "#/lib/motion.ts";

type Degrees = number;
type Seconds = number;
/** Degrees a second. */
type Spin = number;

/** How far a record turns in a second of its song: 33⅓ rpm. */
export const TURN: Degrees = 360_000 / SPIN_MS;
/** How long the platter takes to get most of the way to speed, and to stop. */
const MOTOR: Seconds = 0.28;
/** A change of place bigger than this between two frames is a jump (a cue, a seek), not playing. */
const JUMP: Seconds = 0.5;
/** Under this the platter is at rest. */
const AT_REST: Spin = 0.5;
/** The longest and shortest a frame counts for, so a sleeping page does not fling the record. */
const FRAME: { least: Seconds; most: Seconds } = { least: 0.001, most: 0.05 };

/**
 * The tonearm's angle from straight down, about its pivot: at rest beside the record, on the
 * first groove, and on the last. Worked out from where `DeckTurntable` draws the pivot and the
 * platter.
 */
export const ARM = { rest: 23, first: 33.8, last: 51.7 } as const;

/** The tonearm's angle: beside the record when `on` is false, else as far in as the song is. */
export function armAngle(on: boolean, position: Seconds, length: Seconds): Degrees {
	if (!on) {
		return ARM.rest;
	}
	const played = length > 0 ? Math.max(0, Math.min(1, position / length)) : 0;
	return ARM.first + played * (ARM.last - ARM.first);
}

/** Where a hot cue's sticker is round the label, so it is at the top when the song is at the cue. */
export function stickerAngle(cueStart: Seconds): Degrees {
	return -((cueStart * TURN) % 360);
}

/** A platter as it stands: how far it has turned, how fast it turns, and where its song was. */
export interface Platter {
	angle: Degrees;
	speed: Spin;
	place: Seconds;
}

/** A platter stopped with its song at `place`. */
export function restingPlatter(place: Seconds): Platter {
	return { angle: place * TURN, speed: 0, place };
}

/**
 * The platter `elapsed` seconds on, its song now at `place`. It turns as fast as the song moves,
 * but takes a moment to get there, as a motor does, so a play spins up and a pause runs down. A
 * jump (a cue, a seek) turns it there at once, which keeps the stickers true. With `still` (Reduce
 * Motion) it has no weight: it is only ever where the song is.
 */
export function turnPlatter(
	was: Platter,
	place: Seconds,
	elapsed: Seconds,
	still: boolean,
): Platter {
	if (still) {
		return restingPlatter(place);
	}
	const frame = Math.min(FRAME.most, Math.max(FRAME.least, elapsed));
	const moved = place - was.place;
	const jumped = Math.abs(moved) > JUMP;
	const wanted = jumped ? 0 : (moved / frame) * TURN;
	const speed = was.speed + (wanted - was.speed) * (1 - Math.exp(-frame / MOTOR));
	return { angle: was.angle + (jumped ? moved * TURN : 0) + speed * frame, speed, place };
}

/** Whether the platter still has to be turned each frame: it plays, or has not run down yet. */
export function platterTurns(platter: Platter, playing: boolean): boolean {
	return playing || Math.abs(platter.speed) > AT_REST;
}
