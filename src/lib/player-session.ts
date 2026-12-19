import type { z } from "zod";
import {
	type Device,
	type StoredPosition,
	type StoredQueue,
	type StoredSession,
	storedPositionSchema,
	storedQueueSchema,
	systemPlayer,
	type Track,
} from "#/lib/api.ts";
import type { EngineState, Seconds } from "#/lib/audio-engine.ts";
import { storage } from "#/lib/player-settings.ts";

/**
 * The play queue and the position in its song, remembered on this device so the next launch opens
 * paused where the player was left. The position is kept apart from the queue so the write made
 * while a song plays stays small, and it names its song so it never lands on another one.
 */

const QUEUE_KEY = "manplay.player.queue";
const POSITION_KEY = "manplay.player.position";

type Reads = Pick<Storage, "getItem">;
type Writes = Pick<Storage, "setItem" | "removeItem">;

function read<T>(from: Reads | null, key: string, schema: z.ZodType<T>): T | null {
	try {
		const raw = from?.getItem(key);
		if (raw == null) {
			return null;
		}
		const parsed = schema.safeParse(JSON.parse(raw));
		return parsed.success ? parsed.data : null;
	} catch {
		return null;
	}
}

/** Remembers one value; not remembered when storage refuses, and the player works on. */
function write(to: Writes | null, key: string, value: unknown): void {
	try {
		to?.setItem(key, JSON.stringify(value));
	} catch {
		// Not remembered.
	}
}

/** The queue as it was left; null when none is stored or it cannot be read. */
export function readStoredQueue(from: Reads | null = storage()): StoredQueue | null {
	return read(from, QUEUE_KEY, storedQueueSchema);
}

/** The position as it was left; null when none is stored or it cannot be read. */
export function readStoredPosition(from: Reads | null = storage()): StoredPosition | null {
	return read(from, POSITION_KEY, storedPositionSchema);
}

export function saveQueue(queue: StoredQueue, to: Writes | null = storage()): void {
	write(to, QUEUE_KEY, queue);
}

export function savePosition(position: StoredPosition, to: Writes | null = storage()): void {
	write(to, POSITION_KEY, position);
}

/** Forgets the queue and the position: nothing is loaded. */
export function clearSession(to: Writes | null = storage()): void {
	try {
		to?.removeItem(QUEUE_KEY);
		to?.removeItem(POSITION_KEY);
	} catch {
		// Nothing more to do.
	}
}

/** A queue to load paused at launch, made of the library's songs. */
export interface Restored {
	queue: readonly Track[];
	index: number;
	/** Where in `queue[index]` to start. */
	at: Seconds;
	/** The queue before shuffle mixed it; null when not shuffled. */
	source: readonly Track[] | null;
}

/**
 * The stored queue made of the songs the library still has; songs gone from it drop out quietly.
 * The loaded song comes back at the stored position. When it is gone, the song after it is loaded
 * from its start, and nothing is put back when no song came after it.
 */
export function restored(
	stored: StoredQueue,
	position: StoredPosition | null,
	tracks: ReadonlyMap<number, Track>,
): Restored | null {
	const known = (ids: readonly number[]) => ids.flatMap((id) => tracks.get(id) ?? []);
	const queue = known(stored.ids);
	// The loaded song, or the one after it when it is gone, lands right after the survivors before it.
	const index = known(stored.ids.slice(0, stored.index)).length;
	const track = queue[index];
	if (track === undefined) {
		return null;
	}
	const loadedSurvives = track.id === stored.ids[stored.index];
	return {
		queue,
		index,
		at: loadedSurvives && position?.id === track.id ? position.seconds : 0,
		source: stored.source === null ? null : known(stored.source),
	};
}

/** How far the position may move from the one stored, while a song plays, before it is stored again. */
export const POSITION_SAVE_STEP: Seconds = 5;

/**
 * Stores how the player stands as it changes: the queue when it or the loaded song's place in it
 * changes, the position when it has moved far enough or the player is still. Forgets both when
 * the player lets go of its song; until a song is loaded, what is stored stays, so a launch that
 * could not put the queue back (the library could not be listed) does not lose it.
 */
export class SessionSaver implements SessionKeeper {
	private songs: readonly Track[] | null = null;
	private index = -1;
	private position: StoredPosition | null = null;
	private readonly to: Writes | null;

	constructor(to: Writes | null = storage()) {
		this.to = to;
	}

	/** Takes in the player as it stands now; `source` is the queue before shuffle, or null. */
	saw(state: EngineState, time: Seconds, source: readonly Track[] | null): void {
		const track = state.queue[state.index];
		if (track === undefined) {
			if (this.songs !== null) {
				this.forget();
			}
			return;
		}
		if (state.queue !== this.songs || state.index !== this.index) {
			this.songs = state.queue;
			this.index = state.index;
			saveQueue(
				{
					ids: state.queue.map((song) => song.id),
					index: state.index,
					source: source?.map((song) => song.id) ?? null,
				},
				this.to,
			);
		}
		const last = this.position;
		const moved =
			last === null ||
			last.id !== track.id ||
			Math.abs(time - last.seconds) >= POSITION_SAVE_STEP ||
			(!state.playing && time !== last.seconds);
		if (moved) {
			this.keepPosition({ id: track.id, seconds: time });
		}
	}

	/** Stores the position as it is, however little it moved: the page is going away. */
	leaving(state: EngineState, time: Seconds): void {
		const track = state.queue[state.index];
		if (track !== undefined && (this.position?.id !== track.id || this.position.seconds !== time)) {
			this.keepPosition({ id: track.id, seconds: time });
		}
	}

	private keepPosition(position: StoredPosition): void {
		this.position = position;
		savePosition(position, this.to);
	}

	private forget(): void {
		this.songs = null;
		this.index = -1;
		this.position = null;
		clearSession(this.to);
	}
}

/** Keeps the player as it stands, as it changes. */
export interface SessionKeeper {
	/** Takes in the player as it stands now; `source` is the queue before shuffle, or null. */
	saw(state: EngineState, time: Seconds, source: readonly Track[] | null): void;
	/** The page is going away. */
	leaving(state: EngineState, time: Seconds): void;
}

/** Where a device keeps its player between launches. */
export interface Session {
	/** What was kept at the last run; null when nothing, or when it cannot be read. */
	read(): Promise<StoredSession | null>;
	/** Starts keeping the player; made once what was kept has been put back. */
	keeper(): SessionKeeper;
}

type SystemSession = Pick<typeof systemPlayer, "session" | "setSource">;

/**
 * Where a device keeps its player between launches. A computer's page plays the songs and keeps
 * them in localStorage. On an iPhone the system's player goes on while the page sleeps, so the
 * backend keeps the queue and the position itself (`player/session.rs`), and the page only tells
 * it the order before shuffle, which only the page knows.
 */
export function sessionOf(player: Device["player"], system: SystemSession = systemPlayer): Session {
	if (player === "page") {
		return {
			read: () => {
				const queue = readStoredQueue();
				return Promise.resolve(queue === null ? null : { queue, position: readStoredPosition() });
			},
			keeper: () => new SessionSaver(),
		};
	}
	return {
		read: () => system.session().catch(() => null),
		keeper: () => {
			/** The order before shuffle last told; undefined until one is. */
			let told: readonly Track[] | null | undefined;
			return {
				// With no song loaded the backend forgets on its own, and before one is loaded nothing
				// may be wiped.
				saw: (state, _time, source) => {
					if (state.queue[state.index] === undefined || source === told) {
						return;
					}
					told = source;
					void system.setSource(source?.map((song) => song.id) ?? null).catch(() => undefined);
				},
				leaving: () => undefined,
			};
		},
	};
}
