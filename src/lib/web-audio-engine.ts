import type { StartPoint } from "#/context/player-context.ts";
import { streamPrefetch, type Track, trackUrl } from "#/lib/api.ts";
import {
	type AudioEngine,
	describeError,
	EngineStore,
	NOTHING_LOADED,
	RESTART_THRESHOLD_SECONDS,
	type Seconds,
} from "#/lib/audio-engine.ts";

/** Plays songs in the page, with an `<audio>` element: how a computer plays them. */
export class WebAudioEngine implements AudioEngine {
	private readonly audio = new Audio();
	private readonly store = new EngineStore();
	private readonly listening = new AbortController();
	private startPoint: StartPoint | null = null;
	/** Counts songs loaded, so one overtaken while its address was looked up gives way. */
	private loads = 0;

	readonly getState = this.store.getState;
	readonly getReportedTime = this.store.getReportedTime;
	readonly subscribe = this.store.subscribe;

	constructor(volume: number) {
		this.audio.volume = volume;
		const on = (event: keyof HTMLMediaElementEventMap, handler: () => void) =>
			this.audio.addEventListener(event, handler, { signal: this.listening.signal });
		on("play", () => this.store.change({ playing: true }));
		on("pause", () => this.store.change({ playing: false }));
		// A new source stops the old one without a pause event; a song loaded to edit stays still.
		on("emptied", () => this.store.change({ playing: false }));
		on("timeupdate", () => this.store.report(this.audio.currentTime));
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
			this.audio.currentTime = 0;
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

	setQueue(queue: readonly Track[], index: number): void {
		this.store.change({ queue, index });
		this.prefetchNext();
	}

	resume(): void {
		if (this.store.current() !== null) {
			this.audio.play().catch((e: unknown) => this.store.change({ error: describeError(e) }));
		}
	}

	pause(): void {
		this.audio.pause();
	}

	next(): void {
		this.goTo(this.store.getState().index + 1);
	}

	previous(): void {
		if (this.audio.currentTime > RESTART_THRESHOLD_SECONDS) {
			this.audio.currentTime = 0;
			return;
		}
		this.goTo(this.store.getState().index - 1);
	}

	seek(to: Seconds): void {
		this.audio.currentTime = to;
	}

	setVolume(volume: number): void {
		this.audio.volume = volume;
	}

	setStartPoint(pick: StartPoint | null): void {
		this.startPoint = pick;
	}

	getTime = (): Seconds => this.audio.currentTime;

	dispose(): void {
		this.loads += 1;
		this.listening.abort();
		this.audio.pause();
		this.audio.removeAttribute("src");
	}

	private goTo(index: number): void {
		const { queue } = this.store.getState();
		if (queue[index] !== undefined) {
			this.store.change({ index });
			this.open(true);
			this.prefetchNext();
		}
	}

	private open(play: boolean): void {
		const track = this.store.current();
		if (track === null) {
			return;
		}
		this.loads += 1;
		const load = this.loads;
		this.store.change({ error: null });
		trackUrl(track)
			.then((src) => {
				if (load === this.loads) {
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
		const { queue, index } = this.store.getState();
		const following = queue[index + 1];
		if (following?.fileState === "streamed") {
			streamPrefetch(following.id).catch(() => undefined);
		}
	}

	private loaded(): void {
		const { audio } = this;
		this.store.change({ duration: audio.duration });
		const track = this.store.current();
		if (track === null || this.startPoint === null) {
			return;
		}
		const { src } = audio;
		void Promise.resolve(this.startPoint(track, audio.duration))
			.then((at) => {
				if (at !== null && at > 0 && at < audio.duration && audio.src === src) {
					audio.currentTime = at;
				}
			})
			.catch(() => undefined);
	}

	private ended(): void {
		const { queue, index } = this.store.getState();
		if (index + 1 < queue.length) {
			this.next();
		} else {
			// The queue has run out: nothing is loaded any more, so the player bar can go.
			const { duration, error } = this.store.getState();
			this.store.change({ ...NOTHING_LOADED, duration, error });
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
