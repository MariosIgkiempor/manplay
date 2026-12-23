import type { StartPoint } from "#/context/player-context.ts";
import { listTracks, type SystemPlayerState, systemPlayer, type Track } from "#/lib/api.ts";
import {
	type AudioEngine,
	describeError,
	EngineStore,
	RESTART_THRESHOLD_SECONDS,
	type Repeat,
	type Seconds,
} from "#/lib/audio-engine.ts";

/** How often the position is told to the page while a song plays. */
const REPORT_EVERY_MS = 250;

/**
 * How long after the player last said where it is the position is still worked out: it says so
 * twice a second while it is heard, so a longer silence is a song waiting for more of itself.
 */
const LONGEST_SILENCE: Seconds = 1.2;

const sameSongs = (ids: readonly number[], queue: readonly Track[]) =>
	ids.length === queue.length && ids.every((id, at) => queue[at]?.id === id);

/**
 * Plays songs with the system's player, which goes on while the page sleeps (a locked iPhone).
 * The backend holds the queue (`player.rs`) and says how it stands; what is asked for here shows
 * at once and is corrected by what comes back.
 */
export class NativeAudioEngine implements AudioEngine {
	private readonly store = new EngineStore();
	private startPoint: StartPoint | null = null;
	/** Where the start point put the song that plays; the system's player only knows of 0. */
	private startedAt: Seconds = 0;
	/** Where a hand holds the song; the system player hears of it when it lets go. */
	private heldAt: Seconds | null = null;
	/** The position last heard, and when, so the position between reports can be worked out. */
	private heard = { position: 0, at: 0 };
	private key: number | null = null;
	/** Set while a song asked for here is on its way: what is heard about others is out of date. */
	private asked: { id: number; request: number } | null = null;
	private requests = 0;
	private unlisten: (() => void) | null = null;
	private disposed = false;
	private readonly ticking: ReturnType<typeof setInterval>;
	/** Settles once a system player that outlived the page has been picked up, or found idle. */
	private readonly pickedUp: Promise<void>;

	readonly getState = this.store.getState;
	readonly getReportedTime = this.store.getReportedTime;
	readonly subscribe = this.store.subscribe;

	constructor() {
		systemPlayer
			.onState((state) => void this.hear(state))
			.then((unlisten) => {
				if (this.disposed) {
					unlisten();
				} else {
					this.unlisten = unlisten;
				}
			})
			.catch(() => undefined);
		// A page opened again while a song plays picks up where the player is.
		this.pickedUp = systemPlayer
			.state()
			.then((state) => (state.queue.length > 0 ? this.hear(state) : undefined))
			.catch(() => undefined);
		this.ticking = setInterval(() => {
			if (this.store.getState().playing) {
				this.store.report(this.getTime());
			}
		}, REPORT_EVERY_MS);
	}

	play(queue: readonly Track[], index: number): void {
		void this.start(queue, index, true);
	}

	load(queue: readonly Track[], index: number): void {
		if (queue[index]?.path !== this.store.current()?.path) {
			void this.start(queue, index, false);
		}
	}

	async restore(queue: readonly Track[], index: number, at: Seconds): Promise<boolean> {
		await this.pickedUp;
		const busy = this.store.current() !== null || this.asked !== null;
		if (this.disposed || busy || queue[index] === undefined) {
			return false;
		}
		void this.start(queue, index, false, at);
		return true;
	}

	setQueue(queue: readonly Track[], index: number): void {
		this.store.change({ queue, index });
		this.ask(systemPlayer.setQueue(queue, index));
	}

	resume(): void {
		this.ask(systemPlayer.resume());
	}

	pause(): void {
		this.ask(systemPlayer.pause());
	}

	next(): void {
		this.ask(systemPlayer.next());
	}

	previous(): void {
		const { queue, index } = this.store.getState();
		if (this.startedAt === 0) {
			this.ask(systemPlayer.previous());
		} else if (this.getTime() > this.startedAt + RESTART_THRESHOLD_SECONDS || index === 0) {
			this.seek(this.startedAt);
		} else {
			this.play(queue, index - 1);
		}
	}

	seek(to: Seconds): void {
		if (this.heldAt !== null) {
			this.heldAt = to;
			this.store.report(to);
			return;
		}
		this.place(to);
		this.ask(systemPlayer.seek(to));
	}

	/** The system player plays on under the hand, and goes where it lets go. */
	hold(): void {
		this.heldAt ??= this.getTime();
	}

	letGo(): void {
		const at = this.heldAt;
		this.heldAt = null;
		if (at !== null) {
			this.seek(at);
		}
	}

	/** An iPhone's volume is its buttons'. */
	setVolume(): void {
		// Nothing to set.
	}

	setRepeat(repeat: Repeat): void {
		this.store.change({ repeat });
		this.ask(systemPlayer.setRepeat(repeat));
	}

	setStartPoint(pick: StartPoint | null): void {
		this.startPoint = pick;
	}

	getSpeed = (): number => (this.store.getState().playing && this.heldAt === null ? 1 : 0);

	getTime = (): Seconds => {
		if (this.heldAt !== null) {
			return this.heldAt;
		}
		const { playing, duration } = this.store.getState();
		const since = playing
			? Math.min((performance.now() - this.heard.at) / 1000, LONGEST_SILENCE)
			: 0;
		const time = this.heard.position + since;
		return duration > 0 ? Math.min(time, duration) : time;
	};

	dispose(): void {
		this.disposed = true;
		clearInterval(this.ticking);
		this.unlisten?.();
	}

	/** Loads `queue[index]` at `from` seconds, or where the start point puts it when not given. */
	private async start(
		queue: readonly Track[],
		index: number,
		play: boolean,
		from?: Seconds,
	): Promise<void> {
		const track = queue[index];
		if (track === undefined) {
			return;
		}
		this.requests += 1;
		const request = this.requests;
		this.asked = { id: track.id, request };
		const duration = (track.durationMs ?? 0) / 1000;
		this.startedAt = 0;
		this.heldAt = null;
		this.place(from ?? 0);
		this.store.change({ queue, index, playing: false, duration, error: null });
		const at = from ?? (await this.startOf(track, duration));
		if (request !== this.requests) {
			return;
		}
		this.startedAt = from === undefined ? at : 0;
		try {
			await systemPlayer.play(queue, index, at, play);
		} catch (e) {
			this.store.change({ error: describeError(e) });
		} finally {
			if (this.asked?.request === request) {
				this.asked = null;
			}
		}
	}

	private async startOf(track: Track, duration: Seconds): Promise<Seconds> {
		try {
			const at = (await this.startPoint?.(track, duration)) ?? 0;
			return at > 0 && at < duration ? at : 0;
		} catch {
			return 0;
		}
	}

	private place(position: Seconds): void {
		this.heard = { position, at: performance.now() };
		this.store.report(this.heldAt ?? position);
	}

	private ask(request: Promise<void>): void {
		request.catch((e: unknown) => this.store.change({ error: describeError(e) }));
	}

	private async hear(state: SystemPlayerState): Promise<void> {
		const current = state.queue[state.index] ?? null;
		if (this.asked !== null && current !== this.asked.id) {
			return;
		}
		const queue = await this.songs(state.queue);
		const movedOn = this.asked === null && this.key !== null && state.key !== this.key;
		this.key = state.key;
		if (current === null) {
			this.heldAt = null;
			this.store.unload({ repeat: state.repeat });
			this.place(0);
			return;
		}
		if (movedOn) {
			this.startedAt = 0;
			this.heldAt = null;
		}
		this.place(state.position);
		const { index, playing, duration, error, repeat } = state;
		this.store.change({ queue, index, playing, duration, error, repeat });
		const track = queue[index];
		// The player went on to another song by itself: it starts where the page wants it to.
		if (movedOn && track !== undefined && this.startPoint !== null) {
			const at = await this.startOf(track, duration);
			if (at > 0 && this.key === state.key) {
				this.startedAt = at;
				this.seek(at);
			}
		}
	}

	/** The songs with these ids: the ones this page sent, or the library's after a reload. */
	private async songs(ids: readonly number[]): Promise<readonly Track[]> {
		const { queue } = this.store.getState();
		if (sameSongs(ids, queue)) {
			return queue;
		}
		const known = new Map(queue.map((track) => [track.id, track]));
		const library = ids.every((id) => known.has(id))
			? known
			: new Map((await listTracks()).map((track) => [track.id, track]));
		return ids.flatMap((id) => library.get(id) ?? known.get(id) ?? []);
	}
}
