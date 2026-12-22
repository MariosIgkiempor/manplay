import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Track } from "#/lib/api.ts";
import { createFakeBackend, type FakeBackend } from "./fake-backend.ts";
import {
	ANSWERED_BY_THE_PHONE,
	createNewsDesk,
	type LibraryNews,
	linkLibrary,
	onLibraryNews,
	type SharedLibrary,
	seenFromThePhone,
} from "./shared-library.ts";

const lend = (backend: FakeBackend, over: Partial<SharedLibrary> = {}): SharedLibrary => ({
	answer: (command, args) => Promise.resolve(backend.run(command, args).result),
	tell: () => undefined,
	songs: backend,
	...over,
});

describe("what the phone answers itself", () => {
	it.each([...ANSWERED_BY_THE_PHONE])("%s is a command the phone's backend has", (command) => {
		expect(createFakeBackend("full", undefined, "iphone").knows(command)).toBe(true);
	});

	it.each([
		"list_tracks",
		"list_playlists",
		"list_tags",
		"tag_tracks",
		"create_playlist",
		"smart_tree",
	])("%s is about the library, so the computer answers it", (command) => {
		expect(ANSWERED_BY_THE_PHONE.has(command)).toBe(false);
	});

	it("has the computer's songs streamed, but for the ones it keeps", () => {
		const computer = createFakeBackend("tutorial", "analyse");
		const phone = createFakeBackend("full", undefined, "iphone");
		phone.run("stream_only", { trackIds: [1, 2] });
		phone.run("keep_songs", { trackIds: [2] });
		const songs = seenFromThePhone(
			"list_tracks",
			computer.run("list_tracks", {}).result,
			phone,
		) as Track[];
		expect(new Set(songs.map((song) => song.fileState))).toEqual(new Set(["streamed"]));
		expect([1, 2].map((id) => songs.find((song) => song.id === id)?.kept)).toEqual([false, true]);
		expect(computer.trackById(1)?.fileState).toBe("here");
	});
});

describe("who deleted a song, seen from the phone", () => {
	it.each([true, false])("here on the computer (%s) is the other way round", (here) => {
		const phone = createFakeBackend("full", undefined, "iphone");
		const seen = seenFromThePhone("list_removed_songs", [{ title: "Orbit", here }], phone);
		expect(seen).toEqual([{ title: "Orbit", here: !here }]);
	});
});

describe("the phone's link to the computer's library", () => {
	beforeEach(() => vi.useFakeTimers());
	afterEach(() => vi.useRealTimers());

	const linked = () => {
		const shown: { library: SharedLibrary | null } = { library: null };
		const news = { event: vi.fn(), changed: vi.fn(), restarted: vi.fn() };
		return { shown, news, link: linkLibrary(() => shown.library, news) };
	};
	const answering = (answer: SharedLibrary["answer"]) =>
		lend(createFakeBackend("empty"), { answer });

	it("waits for the computer's frame, then answers", async () => {
		const { shown, news, link } = linked();
		const answer = link.answer("list_tags", {});
		await vi.advanceTimersByTimeAsync(5000);
		shown.library = answering(() => Promise.resolve(["House"]));
		await vi.advanceTimersByTimeAsync(200);
		await expect(answer).resolves.toEqual(["House"]);
		expect(news.restarted).not.toHaveBeenCalled();
	});

	it("asks the next frame what the last one went without answering", async () => {
		const { shown, news, link } = linked();
		shown.library = answering(() => new Promise(() => undefined));
		const answer = link.answer("list_tags", {});
		await vi.advanceTimersByTimeAsync(200);
		shown.library = null;
		await vi.advanceTimersByTimeAsync(200);
		expect(news.restarted).not.toHaveBeenCalled();
		shown.library = answering(() => Promise.resolve(["Techno"]));
		await vi.advanceTimersByTimeAsync(200);
		await expect(answer).resolves.toEqual(["Techno"]);
		expect(news.restarted).toHaveBeenCalledTimes(1);
	});

	it("goes on with the same library after not reaching it for a moment", async () => {
		const { shown, news, link } = linked();
		const tell = vi.fn();
		const library = { ...answering(() => Promise.resolve(1)), tell };
		shown.library = library;
		await vi.advanceTimersByTimeAsync(200);
		shown.library = null;
		await vi.advanceTimersByTimeAsync(200);
		shown.library = library;
		await expect(link.answer("list_tags", {})).resolves.toBe(1);
		expect(tell).toHaveBeenCalledTimes(1);
		expect(news.restarted).not.toHaveBeenCalled();
	});

	it("gives copies, and errors of its own", async () => {
		const { shown, link } = linked();
		const tags = ["House"];
		shown.library = answering((command) =>
			command === "list_tags"
				? Promise.resolve(tags)
				: Promise.reject(new Error("This song is no longer in the library")),
		);
		const answered = await link.answer("list_tags", {});
		expect(answered).toEqual(tags);
		expect(answered).not.toBe(tags);
		await expect(link.answer("tag_tracks", {})).rejects.toThrow(
			/^This song is no longer in the library$/,
		);
	});
});

describe("telling each device what the other did", () => {
	const desk = () => {
		const backend = createFakeBackend("full");
		const phone = { event: vi.fn(), changed: vi.fn() } satisfies LibraryNews;
		const computer = vi.fn();
		const stop = onLibraryNews(computer);
		const newsDesk = createNewsDesk(backend);
		newsDesk.tell(phone);
		return { backend, phone, computer, newsDesk, stop };
	};

	it.each<[string, Record<string, unknown>, boolean]>([
		["list_tracks", {}, false],
		["smart_tree", {}, false],
		["set_library_view", { view: "songs" }, false],
		["tag_tracks", { name: "Sets/Test", trackIds: [1] }, true],
		["create_playlist", { name: "Test set" }, true],
		["set_beat_grid", { trackId: 1, gridBpm: 120, firstBeat: 0, barOffset: 0 }, true],
	])("%s is news to the other device: %s", (command, args, isNews) => {
		const { backend, phone, computer, newsDesk, stop } = desk();
		backend.run(command, args);
		newsDesk.changedBy("computer");
		expect(phone.changed).toHaveBeenCalledTimes(isNews ? 1 : 0);
		expect(computer).not.toHaveBeenCalled();
		newsDesk.changedBy("iphone");
		expect(computer).not.toHaveBeenCalled();
		stop();
	});

	it("tells the computer what the phone changed", () => {
		const { backend, phone, computer, newsDesk, stop } = desk();
		backend.run("create_playlist", { name: "From the phone" });
		newsDesk.changedBy("iphone");
		expect(computer).toHaveBeenCalledWith("changed");
		expect(phone.changed).not.toHaveBeenCalled();
		stop();
	});

	it("passes the backend's events on, with the change that comes with one", () => {
		const { backend, phone, newsDesk, stop } = desk();
		backend.run("tag_tracks", { name: "Sets/Test", trackIds: [1] });
		newsDesk.sent("analysis-progress", { done: 1 });
		expect(phone.event).toHaveBeenCalledWith("analysis-progress", { done: 1 });
		expect(phone.changed).toHaveBeenCalledTimes(1);
		stop();
	});
});
