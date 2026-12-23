import { createContext, useContext } from "react";
import type { Track } from "#/lib/api.ts";
import type { Repeat } from "#/lib/audio-engine.ts";

export interface PlayerApi {
	current: Track | null;
	queue: readonly Track[];
	index: number;
	playing: boolean;
	duration: number;
	volume: number;
	/** Silent without losing the volume; moving the volume ends it. */
	muted: boolean;
	error: string | null;
	repeat: Repeat;
	/** Songs play in random order: the queue is shuffled around the playing song. */
	shuffle: boolean;
	/** Whether Next has a song to go to. */
	hasNext: boolean;
	/** Replace the queue and start playing `queue[index]`; shuffled first when shuffle is on. */
	play: (queue: readonly Track[], index: number) => void;
	/** Play the song at `index` of the queue as it is. */
	jumpTo: (index: number) => void;
	/** Load `queue[index]` without playing it, e.g. to edit its grid; a song already loaded stays. */
	load: (queue: readonly Track[], index: number) => void;
	/** Slot songs in right after the playing one; with nothing playing, play them. */
	playNext: (songs: readonly Track[]) => void;
	/** Add songs to the end of the queue; with nothing playing, play them. */
	addToQueue: (songs: readonly Track[]) => void;
	/** Take the song at `at` out of the queue; the playing song stays. */
	removeFromQueue: (at: number) => void;
	/** Move the song at `from` of the queue to `to`. */
	moveInQueue: (from: number, to: number) => void;
	/** Take out every song waiting after the playing one. */
	clearUpcoming: () => void;
	setRepeat: (repeat: Repeat) => void;
	/** On, shuffles the songs around the playing one; off, puts them back in their order. */
	setShuffle: (on: boolean) => void;
	toggleMute: () => void;
	toggle: () => void;
	next: () => void;
	prev: () => void;
	seek: (seconds: number) => void;
	/** Holds the song under a hand that scrubs it: it moves only by `seek` until `letGo`. */
	hold: () => void;
	letGo: () => void;
	/** The audio element's position right now, finer than {@link usePlayerTime}. */
	getTime: () => number;
	/** How fast the song moves by itself right now, 1 its own speed; 0 while stopped or held. */
	getSpeed: () => number;
	setVolume: (volume: number) => void;
	/**
	 * Where each song starts from now on, asked as it loads (seconds, or null for the beginning);
	 * `null` puts it back to the beginning for every song.
	 */
	setStartPoint: (pick: StartPoint | null) => void;
}

/**
 * Where a song should start once it has loaded, knowing its length; null for the beginning. It
 * may take a moment to know (its cues are read first); a song changed meanwhile is left alone.
 */
export type StartPoint = (track: Track, duration: number) => number | null | Promise<number | null>;

export const PlayerContext = createContext<PlayerApi | null>(null);

/**
 * The position as the audio element reports it, a few times a second while it plays. It has a
 * context of its own so that only what shows the time is drawn again on each report, not every
 * list that asks the player which song is on.
 */
export const PlayerTimeContext = createContext(0);

/** Seconds into the playing song, updated a few times a second. */
export function usePlayerTime(): number {
	return useContext(PlayerTimeContext);
}

export function usePlayer(): PlayerApi {
	const ctx = useContext(PlayerContext);
	if (ctx === null) {
		throw new Error("usePlayer must be used inside <PlayerProvider>");
	}
	return ctx;
}
