import { SPIN_MS } from "#/lib/motion.ts";

type Degrees = number;
type Seconds = number;
/** Degrees a second. */
type Spin = number;

/** How far a record turns in a second of its song: 33⅓ rpm. */
export const TURN: Degrees = 360_000 / SPIN_MS;
/** How long the platter takes to get most of the way to speed, and to stop. */
const MOTOR: Seconds = 0.28;
/** The same under a hand, which the record follows closely. */
const HAND: Seconds = 0.04;
/** How long a hand takes to have the record, and the motor to have it back. */
const GRIP: Seconds = 0.08;
const HAND_BACK: Seconds = 0.5;
/**
 * A change of place between two frames bigger than this is a jump (a cue, a seek, a loop coming
 * round), not playing. Back is the shorter: a short loop goes back less than a seek does, and a
 * hand on the record never takes it back that far in a frame.
 */
const JUMP: { on: Seconds; back: Seconds } = { on: 0.5, back: 0.1 };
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
	/** How long it takes to follow its song now: the motor's weight, or a hand's grip. */
	weight: Seconds;
}

/** A platter stopped with its song at `place`. */
export function restingPlatter(place: Seconds): Platter {
	return { angle: place * TURN, speed: 0, place, weight: MOTOR };
}

/**
 * The platter `elapsed` seconds on, its song now at `place`. It turns as fast as the song moves,
 * but takes a moment to get there, as a motor does, so a play spins up and a pause runs down. A
 * jump (a cue, a seek, a loop coming round) turns it there at once at the speed it had, which
 * keeps the stickers true. With `still` (Reduce Motion) it has no weight: it is only ever where
 * the song is. `held` by a hand it follows closely.
 */
export function turnPlatter(
	was: Platter,
	place: Seconds,
	elapsed: Seconds,
	still: boolean,
	held = false,
): Platter {
	if (still) {
		return restingPlatter(place);
	}
	const frame = Math.min(FRAME.most, Math.max(FRAME.least, elapsed));
	const moved = place - was.place;
	if (moved > JUMP.on || moved < -JUMP.back) {
		return { angle: was.angle + moved * TURN, speed: was.speed, place, weight: was.weight };
	}
	const wanted = (moved / frame) * TURN;
	const goal = held ? HAND : MOTOR;
	const weight = goal + (was.weight - goal) * Math.exp(-frame / (held ? GRIP : HAND_BACK));
	const speed = was.speed + (wanted - was.speed) * (1 - Math.exp(-frame / weight));
	// The turn over the frame exactly, however long it was: what the platter loses getting to
	// speed it gains running down, so frames of uneven length never leave it off its song.
	const lag = was.speed * was.weight - speed * weight;
	return {
		angle: was.angle + moved * TURN + lag,
		speed,
		place,
		weight,
	};
}

/** How far a pointer goes round the point `centre` from `from` to `to`, the short way, clockwise. */
export function turnedRound(
	centre: { x: number; y: number },
	from: { x: number; y: number },
	to: { x: number; y: number },
): Degrees {
	const angle = (p: { x: number; y: number }) => Math.atan2(p.y - centre.y, p.x - centre.x);
	const turned = ((angle(to) - angle(from)) * 180) / Math.PI;
	return turned - 360 * Math.round(turned / 360);
}

/** Whether the platter still has to be turned each frame: its song moves, or it has not run down yet. */
export function platterTurns(platter: Platter, moving: boolean): boolean {
	return moving || Math.abs(platter.speed) > AT_REST;
}
