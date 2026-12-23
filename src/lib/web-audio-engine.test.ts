import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Track } from "#/lib/api.ts";

const streamPrefetch = vi.hoisted(() => vi.fn());
const trackUrl = vi.hoisted(() => vi.fn());
vi.mock("#/lib/api.ts", () => ({ streamPrefetch, trackUrl }));

const { WebAudioEngine } = await import("./web-audio-engine.ts");
type Engine = InstanceType<typeof WebAudioEngine>;

/** The parts of an `<audio>` element the engine uses. */
class FakeAudio extends EventTarget {
	src = "";
	volume = 1;
	currentTime = 0;
	duration = 200;
	paused = true;
	seeking = false;
	play() {
		this.paused = false;
		this.dispatchEvent(new Event("play"));
		return Promise.resolve();
	}
	pause() {
		this.paused = true;
		this.dispatchEvent(new Event("pause"));
	}
	removeAttribute() {
		this.src = "";
	}
}

const song = (id: number, fileState: Track["fileState"] = "here") =>
	({ id, path: `/${id}.mp3`, fileState }) as Track;
const QUEUE = [song(1), song(2, "streamed"), song(3)];

let audio: FakeAudio;
const settle = () => new Promise((done) => setTimeout(done, 0));

beforeEach(() => {
	vi.stubGlobal(
		"Audio",
		class extends FakeAudio {
			constructor() {
				super();
				audio = this;
			}
		},
	);
	streamPrefetch.mockReset().mockResolvedValue(undefined);
	trackUrl.mockReset().mockImplementation(({ path }: Track) => Promise.resolve(`url:${path}`));
});
afterEach(() => vi.unstubAllGlobals());

describe("WebAudioEngine", () => {
	it("plays the song and brings the next one down when it is streamed", async () => {
		const engine = new WebAudioEngine(0.5);
		engine.play(QUEUE, 0);
		await settle();
		expect(audio).toMatchObject({ src: "url:/1.mp3", volume: 0.5 });
		expect(engine.getState()).toMatchObject({ index: 0, playing: true });
		expect(streamPrefetch).toHaveBeenCalledWith(2);
	});

	it("loads without playing", async () => {
		const engine = new WebAudioEngine(1);
		engine.load(QUEUE, 2);
		await settle();
		expect(audio.src).toBe("url:/3.mp3");
		expect(engine.getState().playing).toBe(false);
	});

	it("puts a queue back paused where it was left, and starts the next song at the start point", async () => {
		const engine = new WebAudioEngine(1);
		engine.setStartPoint(() => 30);
		await expect(engine.restore(QUEUE, 2, 75)).resolves.toBe(true);
		expect(engine.getReportedTime()).toBe(75);
		await settle();
		audio.dispatchEvent(new Event("loadedmetadata"));
		await settle();
		expect(audio).toMatchObject({ src: "url:/3.mp3", currentTime: 75 });
		expect(engine.getState()).toMatchObject({ index: 2, playing: false });
		engine.play(QUEUE, 0);
		await settle();
		audio.dispatchEvent(new Event("loadedmetadata"));
		await settle();
		expect(audio).toMatchObject({ src: "url:/1.mp3", currentTime: 30 });
	});

	it("shows a seek at once while paused, also in a song put back that has not been read yet", async () => {
		const engine = new WebAudioEngine(1);
		await engine.restore(QUEUE, 2, 75);
		engine.seek(120);
		expect(engine.getReportedTime()).toBe(120);
		expect(engine.getTime()).toBe(120);
		await settle();
		audio.dispatchEvent(new Event("loadedmetadata"));
		expect(audio.currentTime).toBe(120);
		engine.seek(40);
		expect(engine.getReportedTime()).toBe(40);
		engine.previous();
		expect(engine.getReportedTime()).toBe(0);
		expect(engine.getState()).toMatchObject({ index: 2, playing: false });
	});

	it("puts nothing back over a song already loaded", async () => {
		const engine = new WebAudioEngine(1);
		engine.play(QUEUE, 0);
		await expect(engine.restore(QUEUE, 2, 75)).resolves.toBe(false);
		await settle();
		expect(audio.src).toBe("url:/1.mp3");
		expect(engine.getState()).toMatchObject({ index: 0, playing: true });
	});

	it("does not show the position of the song before as the next one's", async () => {
		const engine = new WebAudioEngine(1);
		engine.play(QUEUE, 0);
		await settle();
		trackUrl.mockReturnValueOnce(new Promise(() => undefined));
		engine.next();
		audio.currentTime = 120;
		audio.dispatchEvent(new Event("timeupdate"));
		expect(engine.getReportedTime()).toBe(0);
	});

	it("gives way when a later song is asked for while an address is looked up", async () => {
		const engine = new WebAudioEngine(1);
		let answerFirst: (url: string) => void = vi.fn();
		trackUrl.mockReturnValueOnce(
			new Promise<string>((done) => {
				answerFirst = done;
			}),
		);
		engine.play(QUEUE, 0);
		engine.play(QUEUE, 2);
		await settle();
		answerFirst("url:/1.mp3");
		await settle();
		expect(audio.src).toBe("url:/3.mp3");
	});

	it.each([
		{ position: 2, index: 0, why: "near the start goes to the song before" },
		{ position: 4, index: 1, why: "further in starts the song again" },
	])("previous $why", async ({ position, index }) => {
		const engine = new WebAudioEngine(1);
		engine.play(QUEUE, 1);
		await settle();
		audio.currentTime = position;
		engine.previous();
		expect(engine.getState().index).toBe(index);
	});

	it.each([
		{ position: 32, index: 0, at: 30, why: "just after its start point goes to the song before" },
		{ position: 40, index: 1, at: 30, why: "further in goes back to the start point" },
	])("previous $why", async ({ position, index, at }) => {
		const engine = new WebAudioEngine(1);
		engine.setStartPoint(() => 30);
		engine.play(QUEUE, 1);
		await settle();
		audio.dispatchEvent(new Event("loadedmetadata"));
		await settle();
		audio.currentTime = position;
		engine.previous();
		await settle();
		audio.dispatchEvent(new Event("loadedmetadata"));
		await settle();
		expect(engine.getState().index).toBe(index);
		expect(audio.currentTime).toBe(at);
	});

	it("goes on at the end of a song, and lets go after the last one", async () => {
		const engine = new WebAudioEngine(1);
		engine.play(QUEUE, 1);
		await settle();
		audio.dispatchEvent(new Event("ended"));
		expect(engine.getState().index).toBe(2);
		audio.dispatchEvent(new Event("ended"));
		expect(engine.getState()).toMatchObject({ queue: [], playing: false });
	});

	it("starts the queue over after its last song under repeat all", async () => {
		const engine = new WebAudioEngine(1);
		engine.setRepeat("all");
		engine.play([song(1), song(2)], 0);
		await settle();
		audio.dispatchEvent(new Event("ended"));
		await settle();
		expect(engine.getState()).toMatchObject({ index: 1, playing: true });
		audio.dispatchEvent(new Event("ended"));
		await settle();
		expect(engine.getState()).toMatchObject({ index: 0, playing: true });
		expect(audio.src).toBe("url:/1.mp3");
	});

	it("plays the song again from its start under repeat one, and Next still goes on", async () => {
		const engine = new WebAudioEngine(1);
		engine.setStartPoint(() => 30);
		engine.play([song(1), song(2)], 0);
		engine.setRepeat("one");
		await settle();
		audio.currentTime = 190;
		audio.dispatchEvent(new Event("ended"));
		await settle();
		expect(engine.getState()).toMatchObject({ index: 0, playing: true, repeat: "one" });
		expect(audio.currentTime).toBe(30);
		engine.next();
		await settle();
		expect(engine.getState().index).toBe(1);
		expect(audio.src).toBe("url:/2.mp3");
	});

	it("brings the first song down ahead at the end of the queue under repeat all", () => {
		const engine = new WebAudioEngine(1);
		engine.play([song(1, "streamed"), song(2)], 1);
		expect(streamPrefetch).not.toHaveBeenCalled();
		engine.setRepeat("all");
		expect(streamPrefetch).toHaveBeenCalledWith(1);
	});

	it.each([
		{ index: 0, error: "Could not play this file" },
		{ index: 1, error: "Could not stream this song: the Remote Library may be out of reach" },
	])("says $error", ({ index, error }) => {
		const engine = new WebAudioEngine(1);
		engine.play(QUEUE, index);
		audio.dispatchEvent(new Event("error"));
		expect(engine.getState().error).toBe(error);
	});

	describe("under a hand", () => {
		async function playing(at: number) {
			const engine = new WebAudioEngine(1);
			engine.play(QUEUE, 0);
			await settle();
			audio.currentTime = at;
			return engine;
		}

		it("is silent and stays where the hand puts it, and still counts as playing", async () => {
			const engine = await playing(50);
			engine.hold();
			engine.seek(48);
			audio.dispatchEvent(new Event("timeupdate"));
			expect(audio).toMatchObject({ paused: true, currentTime: 50 });
			expect(engine.getState().playing).toBe(true);
			expect([engine.getTime(), engine.getReportedTime(), engine.getSpeed()]).toEqual([48, 48, 0]);
		});

		it.each([
			{ change: "nothing", act: () => undefined, plays: true },
			{ change: "pause", act: (engine: Engine) => engine.pause(), plays: false },
			{
				change: "pause and play",
				act: (engine: Engine) => {
					engine.pause();
					engine.resume();
				},
				plays: true,
			},
		])("goes on from there when let go after $change", async ({ act, plays }) => {
			const engine = await playing(50);
			engine.hold();
			engine.seek(48);
			act(engine);
			expect(audio.paused).toBe(true);
			engine.letGo();
			expect(audio).toMatchObject({ paused: !plays, currentTime: 48 });
			expect(engine.getState().playing).toBe(plays);
		});

		it("is forgotten when another song is asked for", async () => {
			const engine = await playing(50);
			engine.hold();
			engine.next();
			await settle();
			engine.letGo();
			expect(engine.getState()).toMatchObject({ index: 1, playing: true });
			expect(audio).toMatchObject({ paused: false, currentTime: 50 });
		});
	});

	it("stands where it was sought until the sound moves on from there", async () => {
		const engine = new WebAudioEngine(1);
		engine.play(QUEUE, 0);
		await settle();
		engine.seek(30);
		expect(engine.getSpeed()).toBe(0);
		audio.currentTime = 30.02;
		expect(engine.getSpeed()).toBe(1);
	});
});
