import type { StartPoint } from "#/context/player-context.ts";
import type { Track } from "#/lib/api.ts";

export type Seconds = number;

/**
 * What happens when a song ends: the queue goes on and stops after its last song, starts over
 * after it, or the song plays again. In the order the repeat button goes through them.
 */
export const REPEATS = ["off", "all", "one"] as const;

export type Repeat = (typeof REPEATS)[number];

/** The repeat setting the button goes to from `repeat`. */
export const nextRepeat = (repeat: Repeat): Repeat =>
	REPEATS[(REPEATS.indexOf(repeat) + 1) % REPEATS.length] ?? "off";

/** Why the player leaves a song: it finished by itself, or someone pressed Next. */
export type Step = "ended" | "pressed";

/**
 * The position played after `index` in a queue of `length`, or null when the queue stops there.
 * Repeat one plays the song again only when it ends by itself; Next still goes on.
 */
export function nextIndex(
	length: number,
	index: number,
	repeat: Repeat,
	step: Step,
): number | null {
	if (index < 0 || index >= length) {
		return null;
	}
	if (repeat === "one" && step === "ended") {
		return index;
	}
	if (index + 1 < length) {
		return index + 1;
	}
	return repeat === "all" ? 0 : null;
}

/** How the player stands, leaving out the position, which changes all the time. */
export interface EngineState {
	queue: readonly Track[];
	index: number;
	playing: boolean;
	duration: Seconds;
	error: string | null;
	repeat: Repeat;
}

export const NOTHING_LOADED: EngineState = {
	queue: [],
	index: 0,
	playing: false,
	duration: 0,
	error: null,
	repeat: "off",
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
	/**
	 * Loads `queue[index]` without playing, at `at` seconds instead of where the start point would
	 * put it: the queue as it was left, at launch. Does nothing when a song is already loaded or
	 * asked for (someone pressed play first, or on the iPhone the system player outlived the page).
	 * Settles once it has decided; true when it loaded the queue.
	 */
	restore(queue: readonly Track[], index: number, at: Seconds): Promise<boolean>;
	/** Changes the songs around the one playing. */
	setQueue(queue: readonly Track[], index: number): void;
	resume(): void;
	pause(): void;
	next(): void;
	previous(): void;
	/** While the song is held, only moves where it will be let go. */
	seek(to: Seconds): void;
	/** A hand comes onto the song: it stays where it is, or where it is sought, until `letGo`. */
	hold(): void;
	/** The hand lets go: the song goes on from there if it was playing. */
	letGo(): void;
	setVolume(volume: number): void;
	setRepeat(repeat: Repeat): void;
	setStartPoint(pick: StartPoint | null): void;
	/** The position right now; read every frame by the waveform. */
	getTime(): Seconds;
	/** How fast the song moves by itself right now: 1, or 0 while stopped, held or finding its place. */
	getSpeed(): number;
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

	/** Nothing is loaded any more; the repeat setting stays, it is not the queue's. */
	unload(part: Partial<EngineState> = {}): void {
		this.change({ ...NOTHING_LOADED, repeat: this.state.repeat, ...part });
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
