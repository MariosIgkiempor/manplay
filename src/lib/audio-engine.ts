import type { StartPoint } from "#/context/player-context.ts";
import type { Track } from "#/lib/api.ts";

export type Seconds = number;

/** How the player stands, leaving out the position, which changes all the time. */
export interface EngineState {
	queue: readonly Track[];
	index: number;
	playing: boolean;
	duration: Seconds;
	error: string | null;
}

export const NOTHING_LOADED: EngineState = {
	queue: [],
	index: 0,
	playing: false,
	duration: 0,
	error: null,
};

/** Going back this far into a song starts it again instead of going to the one before. */
export const RESTART_THRESHOLD_SECONDS: Seconds = 3;

/**
 * Plays the queue. Whoever makes the sound owns the queue, the position and the play state; the
 * page only shows them.
 */
export interface AudioEngine {
	/** Replaces the queue and plays `queue[index]`. */
	play(queue: readonly Track[], index: number): void;
	/** Replaces the queue without playing; a song already loaded stays. */
	load(queue: readonly Track[], index: number): void;
	/** Changes the songs around the one playing. */
	setQueue(queue: readonly Track[], index: number): void;
	resume(): void;
	pause(): void;
	next(): void;
	previous(): void;
	seek(to: Seconds): void;
	setVolume(volume: number): void;
	setStartPoint(pick: StartPoint | null): void;
	/** The position right now; read every frame by the waveform. */
	getTime(): Seconds;
	/** The same object until something in it changes. */
	getState(): EngineState;
	/** The position as last reported, a few times a second while playing. */
	getReportedTime(): Seconds;
	/** Called after the state or the reported position changed. */
	subscribe(listener: () => void): () => void;
	/** Lets go of the player; it is not used again. */
	dispose(): void;
}

/** The state and position every engine keeps, and who is told when they change. */
export class EngineStore {
	private state: EngineState = NOTHING_LOADED;
	private time: Seconds = 0;
	private readonly listeners = new Set<() => void>();

	getState = (): EngineState => this.state;
	getReportedTime = (): Seconds => this.time;

	subscribe = (listener: () => void): (() => void) => {
		this.listeners.add(listener);
		return () => this.listeners.delete(listener);
	};

	current(): Track | null {
		return this.state.queue[this.state.index] ?? null;
	}

	change(part: Partial<EngineState>): void {
		this.state = { ...this.state, ...part };
		this.tell();
	}

	report(time: Seconds): void {
		if (time !== this.time) {
			this.time = time;
			this.tell();
		}
	}

	private tell(): void {
		for (const listener of this.listeners) {
			listener();
		}
	}
}

export function describeError(e: unknown): string | null {
	// Starting a new track aborts the previous play() promise; that is not an error.
	if (e instanceof DOMException && e.name === "AbortError") {
		return null;
	}
	return e instanceof Error ? e.message : String(e);
}
