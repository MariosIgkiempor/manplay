import { afterEach, describe, expect, it, vi } from "vitest";
import type { StoredSession, Track } from "#/lib/api.ts";
import { type EngineState, NOTHING_LOADED } from "#/lib/audio-engine.ts";
import {
	clearSession,
	POSITION_SAVE_STEP,
	readStoredPosition,
	readStoredQueue,
	restored,
	SessionSaver,
	savePosition,
	saveQueue,
	sessionOf,
} from "#/lib/player-session.ts";

/** A localStorage of its own for each test. */
function memory(entries: Record<string, string> = {}) {
	const items = new Map(Object.entries(entries));
	return {
		items,
		getItem: (key: string) => items.get(key) ?? null,
		setItem: (key: string, value: string) => void items.set(key, value),
		removeItem: (key: string) => void items.delete(key),
	};
}

const song = (id: number) => ({ id, path: `/${id}.mp3` }) as Track;
const library = (...have: number[]) => new Map(have.map((id) => [id, song(id)]));
const ids = (tracks: readonly Track[] | null) => tracks?.map((track) => track.id) ?? null;

describe("the stored session", () => {
	it("comes back as it was saved", () => {
		const store = memory();
		saveQueue({ ids: [3, 1, 2], index: 1, source: [1, 2, 3] }, store);
		savePosition({ id: 1, seconds: 42.5 }, store);
		expect(readStoredQueue(store)).toEqual({ ids: [3, 1, 2], index: 1, source: [1, 2, 3] });
		expect(readStoredPosition(store)).toEqual({ id: 1, seconds: 42.5 });
	});

	it("is nothing when missing, unreadable or cleared", () => {
		expect(readStoredQueue(memory())).toBeNull();
		expect(readStoredQueue(null)).toBeNull();
		const broken = memory({
			"manplay.player.queue": '{"ids":[1],"index":-1,"source":null}',
			"manplay.player.position": "not json",
		});
		expect(readStoredQueue(broken)).toBeNull();
		expect(readStoredPosition(broken)).toBeNull();
		const store = memory();
		saveQueue({ ids: [1], index: 0, source: null }, store);
		savePosition({ id: 1, seconds: 3 }, store);
		clearSession(store);
		expect(readStoredQueue(store)).toBeNull();
		expect(readStoredPosition(store)).toBeNull();
	});

	it("is not lost when storage refuses to save", () => {
		const refusing = {
			setItem: () => {
				throw new Error("full");
			},
			removeItem: () => {
				throw new Error("gone");
			},
		};
		expect(() => saveQueue({ ids: [], index: 0, source: null }, refusing)).not.toThrow();
		expect(() => clearSession(refusing)).not.toThrow();
	});
});

describe("restored", () => {
	it("puts the loaded song back at its position", () => {
		const back = restored(
			{ ids: [1, 2, 3], index: 1, source: null },
			{ id: 2, seconds: 40 },
			library(1, 2, 3),
		);
		expect(back).toMatchObject({ index: 1, at: 40, source: null });
		expect(ids(back?.queue ?? null)).toEqual([1, 2, 3]);
	});

	it("starts the loaded song from 0 when the position is another song's", () => {
		const back = restored(
			{ ids: [1, 2], index: 0, source: null },
			{ id: 2, seconds: 40 },
			library(1, 2),
		);
		expect(back).toMatchObject({ index: 0, at: 0 });
	});

	it("leaves out songs the library no longer has, from the queue and the order before shuffle", () => {
		const back = restored(
			{ ids: [4, 1, 3, 2], index: 2, source: [1, 2, 3, 4] },
			{ id: 3, seconds: 12 },
			library(1, 2, 3),
		);
		expect(back).toMatchObject({ index: 1, at: 12 });
		expect(ids(back?.queue ?? null)).toEqual([1, 3, 2]);
		expect(ids(back?.source ?? null)).toEqual([1, 2, 3]);
	});

	it("loads the song after a loaded song that is gone, from its start", () => {
		const back = restored(
			{ ids: [1, 2, 3, 4], index: 1, source: null },
			{ id: 2, seconds: 40 },
			library(1, 3, 4),
		);
		expect(back).toMatchObject({ index: 1, at: 0 });
		expect(back?.queue[1]?.id).toBe(3);
	});

	it("puts nothing back when no song came after a loaded song that is gone, or none is left", () => {
		expect(restored({ ids: [1, 2], index: 1, source: null }, null, library(1))).toBeNull();
		expect(restored({ ids: [1, 2], index: 0, source: null }, null, library())).toBeNull();
		expect(restored({ ids: [], index: 0, source: null }, null, library(1))).toBeNull();
	});
});

describe("SessionSaver", () => {
	const QUEUE = [song(1), song(2), song(3)];
	const loaded = (part: Partial<EngineState> = {}): EngineState => ({
		...NOTHING_LOADED,
		queue: QUEUE,
		index: 0,
		...part,
	});

	it("stores the queue, the order before shuffle and the position once it starts", () => {
		const store = memory();
		new SessionSaver(store).saw(loaded({ index: 1 }), 30, [song(3), song(2), song(1)]);
		expect(readStoredQueue(store)).toEqual({ ids: [1, 2, 3], index: 1, source: [3, 2, 1] });
		expect(readStoredPosition(store)).toEqual({ id: 2, seconds: 30 });
	});

	it("stores the queue again only when it or the loaded song's place changes", () => {
		const store = memory();
		const saver = new SessionSaver(store);
		saver.saw(loaded(), 0, null);
		store.items.delete("manplay.player.queue");
		saver.saw(loaded({ playing: true }), 1, null);
		expect(readStoredQueue(store)).toBeNull();
		saver.saw(loaded({ index: 2 }), 0, null);
		expect(readStoredQueue(store)?.index).toBe(2);
		saver.saw(loaded({ queue: [song(1), song(3)], index: 1 }), 0, null);
		expect(readStoredQueue(store)?.ids).toEqual([1, 3]);
	});

	it("stores the position of a playing song every few seconds, either way", () => {
		const store = memory();
		const saver = new SessionSaver(store);
		const playing = loaded({ playing: true });
		saver.saw(playing, 10, null);
		saver.saw(playing, 10 + POSITION_SAVE_STEP - 1, null);
		expect(readStoredPosition(store)?.seconds).toBe(10);
		saver.saw(playing, 10 + POSITION_SAVE_STEP, null);
		expect(readStoredPosition(store)?.seconds).toBe(10 + POSITION_SAVE_STEP);
		saver.saw(playing, 2, null);
		expect(readStoredPosition(store)?.seconds).toBe(2);
	});

	it("stores every move of the position while paused, and the last one as the page goes", () => {
		const store = memory();
		const saver = new SessionSaver(store);
		saver.saw(loaded({ playing: true }), 10, null);
		saver.saw(loaded({ playing: false }), 11, null);
		expect(readStoredPosition(store)?.seconds).toBe(11);
		saver.saw(loaded({ playing: false }), 11.5, null);
		expect(readStoredPosition(store)?.seconds).toBe(11.5);
		saver.saw(loaded({ playing: true }), 13, null);
		expect(readStoredPosition(store)?.seconds).toBe(11.5);
		saver.leaving(loaded({ playing: true }), 13.2);
		expect(readStoredPosition(store)?.seconds).toBe(13.2);
	});

	it("stores the position of a song played next against that song", () => {
		const store = memory();
		const saver = new SessionSaver(store);
		saver.saw(loaded({ playing: true }), 100, null);
		saver.saw(loaded({ playing: true, index: 1 }), 0, null);
		expect(readStoredPosition(store)).toEqual({ id: 2, seconds: 0 });
	});

	it("forgets the queue and the position when nothing is loaded", () => {
		const store = memory();
		const saver = new SessionSaver(store);
		saver.saw(loaded(), 50, null);
		saver.saw(NOTHING_LOADED, 0, null);
		expect(readStoredQueue(store)).toBeNull();
		expect(readStoredPosition(store)).toBeNull();
		saver.saw(loaded(), 0, null);
		expect(readStoredQueue(store)?.ids).toEqual([1, 2, 3]);
	});

	it("keeps what is stored while no song has been loaded since it started", () => {
		const store = memory();
		saveQueue({ ids: [1, 2], index: 1, source: null }, store);
		savePosition({ id: 2, seconds: 40 }, store);
		new SessionSaver(store).saw(NOTHING_LOADED, 0, null);
		expect(readStoredQueue(store)).toEqual({ ids: [1, 2], index: 1, source: null });
		expect(readStoredPosition(store)).toEqual({ id: 2, seconds: 40 });
	});
});

describe("sessionOf", () => {
	const QUEUE = [song(1), song(2), song(3)];
	const loaded: EngineState = { ...NOTHING_LOADED, queue: QUEUE, index: 1, playing: true };
	const SHUFFLED_FROM = [song(3), song(2), song(1)];

	/** The backend's player as the iPhone's session sees it: what it remembered, and what it was told. */
	function backend(remembered: Promise<StoredSession | null> = Promise.resolve(null)) {
		const told: (readonly number[] | null)[] = [];
		return {
			told,
			session: () => remembered,
			setSource: async (source: readonly number[] | null) => void told.push(source),
		};
	}

	afterEach(() => {
		vi.unstubAllGlobals();
	});

	it("reads a computer's session from localStorage and keeps it there", async () => {
		const store = memory();
		vi.stubGlobal("localStorage", store);
		const session = sessionOf("page", backend());
		await expect(session.read()).resolves.toBeNull();
		session.keeper().saw(loaded, 12, null);
		await expect(session.read()).resolves.toEqual({
			queue: { ids: [1, 2, 3], index: 1, source: null },
			position: { id: 2, seconds: 12 },
		});
	});

	it("reads an iPhone's session from the backend, and nothing when it cannot", async () => {
		const remembered = {
			queue: { ids: [1, 2], index: 1, source: [2, 1] },
			position: { id: 2, seconds: 40 },
		};
		await expect(sessionOf("native", backend(Promise.resolve(remembered))).read()).resolves.toEqual(
			remembered,
		);
		await expect(
			sessionOf("native", backend(Promise.reject(new Error("no data dir")))).read(),
		).resolves.toBeNull();
	});

	it("tells an iPhone's backend the order before shuffle once each time it changes", () => {
		const system = backend();
		const keeper = sessionOf("native", system).keeper();
		keeper.saw(loaded, 0, SHUFFLED_FROM);
		keeper.saw(loaded, 30, SHUFFLED_FROM);
		keeper.saw({ ...loaded, index: 2 }, 0, SHUFFLED_FROM);
		keeper.saw(loaded, 0, null);
		keeper.saw(loaded, 1, null);
		keeper.saw(loaded, 0, QUEUE);
		expect(system.told).toEqual([[3, 2, 1], null, [1, 2, 3]]);
	});

	it("tells an iPhone's backend nothing while no song is loaded", () => {
		const system = backend();
		const keeper = sessionOf("native", system).keeper();
		keeper.saw(NOTHING_LOADED, 0, SHUFFLED_FROM);
		expect(system.told).toEqual([]);
		keeper.saw(loaded, 0, null);
		keeper.saw(NOTHING_LOADED, 0, SHUFFLED_FROM);
		keeper.leaving(loaded, 3);
		expect(system.told).toEqual([null]);
	});

	it("leaves localStorage alone on an iPhone", async () => {
		const store = memory();
		vi.stubGlobal("localStorage", store);
		saveQueue({ ids: [9], index: 0, source: null }, store);
		const session = sessionOf("native", backend());
		await expect(session.read()).resolves.toBeNull();
		const keeper = session.keeper();
		keeper.saw(loaded, 12, SHUFFLED_FROM);
		keeper.saw(NOTHING_LOADED, 0, null);
		keeper.leaving(loaded, 13);
		expect(Object.fromEntries(store.items)).toEqual({
			"manplay.player.queue": '{"ids":[9],"index":0,"source":null}',
		});
	});
});
