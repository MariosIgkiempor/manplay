import { describe, expect, it } from "vitest";
import type { FileState, Track } from "#/lib/api.ts";
import { isOnDevice, onDevice } from "#/lib/on-device.ts";

const song = (id: number, size: number, fileState: FileState, kept: boolean): Track => ({
	id,
	path: `/m/${id}`,
	artist: "A",
	album: "B",
	title: `Song ${id}`,
	size,
	tags: [],
	syncedCount: 0,
	fields: {},
	durationMs: null,
	bitrate: null,
	sampleRate: null,
	bpm: null,
	key: null,
	analyzed: false,
	edited: { bpm: false, key: false, grid: false },
	addedAt: 0,
	fileState,
	kept,
});

describe("onDevice", () => {
	it("counts the songs with a file here where songs have files", () => {
		const songs = [
			song(1, 100, "here", false),
			song(2, 200, "streamed", false),
			song(3, 300, "here", false),
		];
		const here = onDevice(songs, "folder");
		expect([...here.ids]).toEqual([1, 3]);
		expect(here.bytes).toBe(400);
	});

	it("counts the kept songs where every song streams", () => {
		const songs = [
			song(1, 100, "streamed", true),
			song(2, 200, "streamed", false),
			song(3, 300, "streamed", true),
		];
		const here = onDevice(songs, "streamed");
		expect([...here.ids]).toEqual([1, 3]);
		expect(here.bytes).toBe(400);
	});

	it("is empty with no songs here", () => {
		const here = onDevice([song(1, 100, "streamed", false)], "streamed");
		expect(here.ids.size).toBe(0);
		expect(here.bytes).toBe(0);
	});
});

describe("isOnDevice", () => {
	it("goes by the file on a computer and by keeping on a phone", () => {
		expect(isOnDevice(song(1, 1, "here", false), "folder")).toBe(true);
		expect(isOnDevice(song(1, 1, "streamed", true), "folder")).toBe(false);
		expect(isOnDevice(song(1, 1, "streamed", true), "streamed")).toBe(true);
		expect(isOnDevice(song(1, 1, "here", false), "streamed")).toBe(false);
	});
});
