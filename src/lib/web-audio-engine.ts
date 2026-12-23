import type { StartPoint } from "#/context/player-context.ts";
import { streamPrefetch, type Track, trackUrl } from "#/lib/api.ts";
import {
	type AudioEngine,
	describeError,
	EngineStore,
	nextIndex,
	RESTART_THRESHOLD_SECONDS,
	type Repeat,
	type Seconds,
	type Step,
} from "#/lib/audio-engine.ts";

/** Plays songs in the page, with an `<audio>` element: how a computer plays them. */
export class WebAudioEngine implements AudioEngine {
	private readonly audio = new Audio();
	private readonly store = new EngineStore();
	private readonly listening = new AbortController();
	private startPoint: StartPoint | null = null;
	/** Counts songs loaded, so one overtaken while its address was looked up gives way. */
	private loads = 0;
	/** The load whose song the element holds; the one before keeps playing until the next arrives. */
	private sourced = 0;
	/** A load put back at launch, which starts where it was left instead of at the start point. */
	private resumeAt: { load: number; at: Seconds } | null = null;
	/** Where a hand holds the song. The element is paused meanwhile, though the player still plays. */
	private heldAt: Seconds | null = null;
	/** Where the element was last put or started: it stands there a moment before the sound moves. */
	private standsAt: Seconds = 0;
	/** Where the start point put the loaded song, for Previous to go back to. */
	private startedAt: Seconds = 0;

	readonly getState = this.store.getState;
	readonly getReportedTime = this.store.getReportedTime;
	readonly subscribe = this.store.subscribe;

	constructor(volume: number) {
		this.audio.volume = volume;
		const on = (event: keyof HTMLMediaElementEventMap, handler: () => void) =>
			this.audio.addEventListener(event, handler, { signal: this.listening.signal });
		on("play", () => this.store.change({ playing: true }));
		on("pause", () => {
			if (this.audio.paused && this.heldAt === null) {
				this.store.change({ playing: false });
			}
		});
		// A new source stops the old one without a pause event; a song loaded to edit stays still.
		on("emptied", () => this.store.change({ playing: false }));
		// The song before, still playing while the next one's address is looked up, is not this one;
		// nor is the start of a song put back at launch, before it has been moved to where it was left.
		on("timeupdate", () => {
			if (this.sourced === this.loads && this.waiting() === null && this.heldAt === null) {
				this.store.report(this.audio.currentTime);
			}
		});
		on("loadedmetadata", () => this.loaded());
		on("ended", () => this.ended());
		on("error", () => this.failed());
	}

	play(queue: readonly Track[], index: number): void {
		const target = queue[index];
		if (target === undefined) {
			return;
		}
		const again = target.path === this.store.current()?.path;
		this.store.change({ queue, index });
		if (again) {
			this.startedAt = 0;
			this.heldAt = null;
			this.put(0);
			this.resume();
		} else {
			this.open(true);
		}
		this.prefetchNext();
	}

	load(queue: readonly Track[], index: number): void {
		const target = queue[index];
		if (target === undefined || target.path === this.store.current()?.path) {
			return;
		}
		this.store.change({ queue, index });
		this.open(false);
		this.prefetchNext();
	}

	restore(queue: readonly Track[], index: number, at: Seconds): Promise<boolean> {
		if (this.store.current() !== null || queue[index] === undefined) {
			return Promise.resolve(false);
		}
		this.store.change({ queue, index });
		this.open(false);
		this.resumeAt = { load: this.loads, at };
		this.store.report(at);
		this.prefetchNext();
		return Promise.resolve(true);
	}

	setQueue(queue: readonly Track[], index: number): void {
		this.store.change({ queue, index });
		this.prefetchNext();
	}

	resume(): void {
		if (this.heldAt !== null) {
			this.store.change({ playing: true });
		} else if (this.store.current() !== null) {
			this.standsAt = this.audio.currentTime;
			this.audio.play().catch((e: unknown) => this.store.change({ error: describeError(e) }));
		}
	}

	pause(): void {
		if (this.heldAt !== null) {
			this.store.change({ playing: false });
		}
		this.audio.pause();
	}

	next(): void {
		this.step("pressed");
	}

	previous(): void {
		if (this.getTime() > this.startedAt + RESTART_THRESHOLD_SECONDS) {
			this.seek(this.startedAt);
			return;
		}
		this.goTo(this.store.getState().index - 1);
	}

	seek(to: Seconds): void {
		const waiting = this.waiting();
		if (this.heldAt !== null) {
			this.heldAt = to;
		} else if (waiting === null) {
			this.put(to);
		} else {
			waiting.at = to;
		}
		// The element only says so once it has got there, which a paused song may take a while to do.
		this.store.report(to);
	}

	hold(): void {
		if (this.heldAt === null && this.store.current() !== null) {
			this.heldAt = this.getTime();
			this.audio.pause();
		}
	}

	letGo(): void {
		const at = this.heldAt;
		if (at === null) {
			return;
		}
		this.heldAt = null;
		this.seek(at);
		if (this.store.getState().playing) {
			this.resume();
		}
	}

	setVolume(volume: number): void {
		this.audio.volume = volume;
	}

	setRepeat(repeat: Repeat): void {
		this.store.change({ repeat });
		this.prefetchNext();
	}

	setStartPoint(pick: StartPoint | null): void {
		this.startPoint = pick;
	}

	getTime = (): Seconds => this.heldAt ?? this.waiting()?.at ?? this.audio.currentTime;

	getSpeed = (): number => {
		const { audio } = this;
		const moves =
			this.store.getState().playing &&
			this.heldAt === null &&
			!audio.seeking &&
			audio.currentTime > this.standsAt;
		return moves ? 1 : 0;
	};

	dispose(): void {
		this.loads += 1;
		this.listening.abort();
		this.audio.pause();
		this.audio.removeAttribute("src");
	}

	/** The song put back at launch, until the element has read it and can be moved in it. */
	private waiting(): { at: Seconds } | null {
		return this.resumeAt?.load === this.loads ? this.resumeAt : null;
	}

	private put(at: Seconds): void {
		this.standsAt = at;
		this.audio.currentTime = at;
	}

	private goTo(index: number): void {
		const { queue } = this.store.getState();
		if (queue[index] !== undefined) {
			this.store.change({ index });
			this.open(true);
			this.prefetchNext();
		}
	}

	/** Leaves the playing song for the one `nextIndex` gives; false when the queue stops here. */
	private step(step: Step): boolean {
		const { queue, index, repeat } = this.store.getState();
		const to = nextIndex(queue.length, index, repeat, step);
		if (to === null) {
			return false;
		}
		if (to === index) {
			// The same song again: it is loaded already, so it starts over where songs start.
			this.startedAt = 0;
			this.heldAt = null;
			this.put(0);
			this.startAtPick();
			this.resume();
		} else {
			this.goTo(to);
		}
		return true;
	}

	private open(play: boolean): void {
		const track = this.store.current();
		if (track === null) {
			return;
		}
		this.loads += 1;
		const load = this.loads;
		this.startedAt = 0;
		this.heldAt = null;
		this.standsAt = 0;
		this.store.report(0);
		this.store.change({ error: null });
		trackUrl(track)
			.then((src) => {
				if (load === this.loads) {
					this.sourced = load;
					this.audio.src = src;
					if (play) {
						this.resume();
					}
				}
			})
			.catch((e: unknown) => {
				if (load === this.loads) {
					this.store.change({ error: describeError(e) });
				}
			});
	}

	/** The next song, when it is streamed, comes down while this one plays, so it starts at once. */
	private prefetchNext(): void {
		const { queue, index, repeat } = this.store.getState();
		const at = nextIndex(queue.length, index, repeat, "ended");
		const following = at === null || at === index ? undefined : queue[at];
		if (following?.fileState === "streamed") {
			streamPrefetch(following.id).catch(() => undefined);
		}
	}

	private loaded(): void {
		const { audio } = this;
		this.store.change({ duration: audio.duration });
		const resume = this.resumeAt;
		this.resumeAt = null;
		if (resume?.load !== this.loads) {
			this.startAtPick();
		} else if (resume.at > 0 && resume.at < audio.duration) {
			this.put(resume.at);
		} else {
			// Left at its start, or past the end of the song as it is now: it waits at its start.
			this.store.report(audio.currentTime);
		}
	}

	/** Moves to where the page wants the loaded song to start, once it has said. */
	private startAtPick(): void {
		const { audio } = this;
		const track = this.store.current();
		if (track === null || this.startPoint === null) {
			return;
		}
		const { src } = audio;
		void Promise.resolve(this.startPoint(track, audio.duration))
			.then((at) => {
				if (at !== null && at > 0 && at < audio.duration && audio.src === src) {
					this.startedAt = at;
					this.put(at);
				}
			})
			.catch(() => undefined);
	}

	private ended(): void {
		if (!this.step("ended")) {
			// The queue has run out: nothing is loaded any more, so the player bar can go.
			const { duration, error } = this.store.getState();
			this.store.unload({ duration, error });
		}
	}

	private failed(): void {
		this.store.change({
			error:
				this.store.current()?.fileState === "streamed"
					? "Could not stream this song: the Remote Library may be out of reach"
					: "Could not play this file",
		});
	}
}
