import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SystemPlayerState, Track } from "#/lib/api.ts";

const player = vi.hoisted(() => ({
	play: vi.fn(),
	setQueue: vi.fn(),
	next: vi.fn(),
	previous: vi.fn(),
	resume: vi.fn(),
	pause: vi.fn(),
	seek: vi.fn(),
	setRepeat: vi.fn(),
	state: vi.fn(),
	onState: vi.fn(),
}));
const listTracks = vi.hoisted(() => vi.fn());
vi.mock("#/lib/api.ts", () => ({ systemPlayer: player, listTracks }));

const { NativeAudioEngine } = await import("./native-audio-engine.ts");

const song = (id: number) => ({ id, path: `/${id}.mp3`, durationMs: 200_000 }) as Track;
const QUEUE = [song(1), song(2), song(3)];

const heard = (part: Partial<SystemPlayerState>): SystemPlayerState => ({
	queue: [1, 2, 3],
	index: 0,
	key: 1,
	playing: true,
	position: 0,
	duration: 200,
	error: null,
	repeat: "off",
	...part,
});

let tell: (state: SystemPlayerState) => void;
const settle = () => vi.advanceTimersByTimeAsync(0);

beforeEach(() => {
	vi.useFakeTimers();
	for (const fn of Object.values(player)) {
		fn.mockReset().mockResolvedValue(undefined);
	}
	player.state.mockResolvedValue(heard({ queue: [], playing: false }));
	player.onState.mockImplementation((handler: typeof tell) => {
		tell = handler;
		return Promise.resolve(vi.fn());
	});
	listTracks.mockReset().mockResolvedValue(QUEUE);
});
afterEach(() => vi.useRealTimers());

describe("NativeAudioEngine", () => {
	it("shows the song asked for at once and ignores news of the one before", async () => {
		const engine = new NativeAudioEngine();
		player.play.mockReturnValue(new Promise(() => undefined));
		engine.play(QUEUE, 1);
		await settle();
		expect(player.play).toHaveBeenCalledWith(QUEUE, 1, 0, true);
		tell(heard({ index: 0 }));
		await settle();
		expect(engine.getState()).toMatchObject({ index: 1, playing: false });
		tell(heard({ index: 1, key: 2 }));
		await settle();
		expect(engine.getState()).toMatchObject({ index: 1, playing: true });
		engine.dispose();
	});

	it("works out the position between reports and stops at the end", async () => {
		const engine = new NativeAudioEngine();
		engine.play(QUEUE, 0);
		await settle();
		tell(heard({ position: 10 }));
		await settle();
		await vi.advanceTimersByTimeAsync(1000);
		expect(engine.getTime()).toBeCloseTo(11, 1);
		expect(engine.getReportedTime()).toBeCloseTo(11, 1);
		tell(heard({ position: 199.5 }));
		await settle();
		await vi.advanceTimersByTimeAsync(1000);
		expect(engine.getTime()).toBe(200);
		engine.dispose();
	});

	it("stands still once the player stops saying where it is, as a song waiting for more", async () => {
		const engine = new NativeAudioEngine();
		engine.play(QUEUE, 0);
		await settle();
		tell(heard({ position: 10 }));
		await settle();
		await vi.advanceTimersByTimeAsync(2000);
		const stopped = engine.getReportedTime();
		await vi.advanceTimersByTimeAsync(5000);
		expect(engine.getReportedTime()).toBe(stopped);
		engine.dispose();
	});

	it("stays where a hand holds it, and tells the player only when it lets go", async () => {
		const engine = new NativeAudioEngine();
		engine.play(QUEUE, 0);
		await settle();
		tell(heard({ position: 10 }));
		await settle();
		engine.hold();
		engine.seek(50);
		tell(heard({ position: 11 }));
		await vi.advanceTimersByTimeAsync(1000);
		expect([engine.getTime(), engine.getReportedTime(), engine.getSpeed()]).toEqual([50, 50, 0]);
		expect(player.seek).not.toHaveBeenCalled();
		engine.letGo();
		expect(player.seek).toHaveBeenCalledExactlyOnceWith(50);
		await vi.advanceTimersByTimeAsync(1000);
		expect(engine.getTime()).toBeCloseTo(51, 1);
		engine.dispose();
	});

	it("lets go by itself when the player goes on to the next song", async () => {
		const engine = new NativeAudioEngine();
		engine.play(QUEUE, 0);
		await settle();
		tell(heard({ position: 199 }));
		await settle();
		engine.hold();
		tell(heard({ index: 1, key: 2, position: 0 }));
		await settle();
		engine.letGo();
		expect(engine.getTime()).toBeCloseTo(0, 1);
		expect(player.seek).not.toHaveBeenCalled();
		engine.dispose();
	});

	it("picks up a song that was playing before the page was opened again", async () => {
		player.state.mockResolvedValue(heard({ index: 2, position: 40 }));
		const engine = new NativeAudioEngine();
		await settle();
		expect(engine.getState()).toMatchObject({ queue: QUEUE, index: 2, playing: true });
		expect(engine.getTime()).toBeCloseTo(40, 1);
		engine.dispose();
	});

	it("puts a queue back paused where it was left, not at the start point", async () => {
		const engine = new NativeAudioEngine();
		engine.setStartPoint(() => 30);
		await expect(engine.restore(QUEUE, 1, 75)).resolves.toBe(true);
		expect(engine.getState()).toMatchObject({ queue: QUEUE, index: 1, playing: false });
		expect(engine.getReportedTime()).toBe(75);
		await settle();
		expect(player.play).toHaveBeenCalledWith(QUEUE, 1, 75, false);
		engine.dispose();
	});

	it("puts nothing back when the system's player already holds a queue", async () => {
		player.state.mockResolvedValue(heard({ index: 2, position: 40 }));
		const engine = new NativeAudioEngine();
		await expect(engine.restore(QUEUE, 0, 75)).resolves.toBe(false);
		expect(player.play).not.toHaveBeenCalled();
		expect(engine.getState()).toMatchObject({ index: 2, playing: true });
		engine.dispose();
	});

	it("starts a song the player went on to by itself where the page wants it", async () => {
		const engine = new NativeAudioEngine();
		engine.setStartPoint((track) => track.id * 10);
		engine.play(QUEUE, 0);
		await settle();
		expect(player.play).toHaveBeenCalledWith(QUEUE, 0, 10, true);
		tell(heard({ key: 1 }));
		await settle();
		expect(player.seek).not.toHaveBeenCalled();
		tell(heard({ index: 1, key: 2 }));
		await settle();
		expect(player.seek).toHaveBeenCalledWith(20);
		engine.dispose();
	});

	it("asks the system's player to repeat, and starts a song played again where the page wants it", async () => {
		const engine = new NativeAudioEngine();
		engine.setStartPoint(() => 15);
		engine.play(QUEUE, 0);
		await settle();
		engine.setRepeat("one");
		expect(player.setRepeat).toHaveBeenCalledWith("one");
		expect(engine.getState().repeat).toBe("one");
		tell(heard({ key: 1, repeat: "one" }));
		await settle();
		// The song ended and was loaded again: the same place in the queue, a new key.
		tell(heard({ key: 2, repeat: "one" }));
		await settle();
		expect(player.seek).toHaveBeenCalledWith(15);
		expect(engine.getState()).toMatchObject({ index: 0, repeat: "one" });
		engine.dispose();
	});

	it("keeps the repeat setting the system's player has once its queue runs out", async () => {
		const engine = new NativeAudioEngine();
		engine.play(QUEUE, 2);
		await settle();
		tell(heard({ queue: [], index: 0, key: null, playing: false, repeat: "all" }));
		await settle();
		expect(engine.getState()).toMatchObject({ queue: [], repeat: "all" });
		engine.dispose();
	});

	it.each([
		{ position: 32, why: "just after its start point goes to the song before" },
		{ position: 40, why: "further in goes back to the start point" },
	])("previous $why", async ({ position }) => {
		const engine = new NativeAudioEngine();
		engine.setStartPoint(() => 30);
		engine.play(QUEUE, 1);
		await settle();
		tell(heard({ index: 1, key: 2, position }));
		await settle();
		player.play.mockClear();
		engine.previous();
		await settle();
		if (position === 32) {
			expect(player.play).toHaveBeenCalledWith(QUEUE, 0, 30, true);
		} else {
			expect(player.seek).toHaveBeenCalledWith(30);
		}
		expect(player.previous).not.toHaveBeenCalled();
		engine.dispose();
	});

	it("leaves Previous to the system's player for a song that started at its beginning", async () => {
		const engine = new NativeAudioEngine();
		engine.play(QUEUE, 1);
		await settle();
		engine.previous();
		expect(player.previous).toHaveBeenCalled();
		engine.dispose();
	});

	it("says why a song could not play", async () => {
		const engine = new NativeAudioEngine();
		player.play.mockRejectedValue(new Error("No connection"));
		engine.play(QUEUE, 0);
		await settle();
		expect(engine.getState().error).toBe("No connection");
		engine.dispose();
	});
});
