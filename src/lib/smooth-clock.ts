/** The audio this much further on than shown was moved there (a seek). */
const SNAP = 0.25;
/** The audio going back this much was moved there (a seek, a loop); less is a late reading. */
const WENT_BACK = 0.1;
/** Shown this far ahead of an audio clock that stands still, the shown one stands still too. */
const FURTHEST_AHEAD = 0.5;
/** Waiting for the audio is over this near to it. */
const CAUGHT_UP = 0.01;
/** The audio's readings are compared over two spans of this many seconds. */
const SPAN = 0.5;
/** How fast the shown clock may run ahead of or behind real time while it catches up. */
const CATCH_UP = 0.04;

export interface SmoothClock {
	/** Seconds shown last frame. */
	shown: number;
	/** What the audio's clock read last frame. */
	actual: number;
	/** `performance.now()` of the last frame. */
	at: number;
	/** How fast the song moved last frame, 1 its own speed. */
	speed: number;
	/**
	 * How far the audio's clock was ahead of the wall clock (run at the song's speed), at most, in
	 * the span being measured now and in the one before it. Null while the song stands still or the
	 * audio is waited for.
	 */
	lead: { now: number; before: number; since: number } | null;
}

export function createSmoothClock(seconds: number, nowMs: number): SmoothClock {
	return { shown: seconds, actual: seconds, at: nowMs, speed: 0, lead: null };
}

/**
 * The position to draw this frame. The audio element's clock moves in steps and is never ahead
 * of the sound, so each reading is at or a little behind the truth: the largest lead it showed
 * over the wall clock lately is the best estimate of where the sound is. The shown position
 * runs with the wall clock and drifts toward that estimate, so it moves the same distance every
 * frame instead of surging at each of the audio's steps.
 *
 * `speed` is how fast the song moves by itself, 1 its own speed. At 0 (stopped, or held by a
 * hand) and whenever it changes, `actual` is shown as it is.
 *
 * WebKit's clock runs on for half a second after a seek and then stands still for almost as long,
 * until the sound has caught up with it. The shown position never goes back for that: it slows
 * down until the audio is there.
 */
export function tick(clock: SmoothClock, actual: number, nowMs: number, speed: number): number {
	const wall = nowMs / 1000;
	const elapsed = (nowMs - clock.at) / 1000;
	const predicted = clock.shown + elapsed * speed;
	const moved =
		speed !== clock.speed || actual - predicted > SNAP || clock.actual - actual > WENT_BACK;
	clock.at = nowMs;
	clock.speed = speed;
	clock.actual = actual;
	const ahead = actual - wall * speed;
	if (speed === 0 || moved) {
		clock.shown = actual;
		clock.lead = speed === 0 ? null : { now: ahead, before: ahead, since: wall };
		return actual;
	}
	const early = clock.shown - actual;
	if (early > SNAP || (clock.lead === null && early > CAUGHT_UP)) {
		clock.lead = null;
		clock.shown += elapsed * speed * Math.max(0, 1 - early / FURTHEST_AHEAD);
		return clock.shown;
	}
	const lead = clock.lead ?? { now: ahead, before: ahead, since: wall };
	if (wall - lead.since > SPAN) {
		lead.before = lead.now;
		lead.now = ahead;
		lead.since = wall;
	} else {
		lead.now = Math.max(lead.now, ahead);
	}
	clock.lead = lead;
	const target = wall * speed + Math.max(lead.now, lead.before);
	const reach = CATCH_UP * elapsed;
	clock.shown = predicted + Math.max(-reach, Math.min(reach, target - predicted));
	return clock.shown;
}
