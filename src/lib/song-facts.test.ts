import { describe, expect, expectTypeOf, it } from "vitest";
import type {
	EditHistoryEntry,
	FileRemoval,
	RemovedSong,
	SongRef,
	Track,
	UsbTrack,
} from "#/lib/api.ts";
import { type SongLike, songFacts } from "#/lib/song-facts.ts";

describe("SongLike", () => {
	it("takes every song type as it comes", () => {
		expectTypeOf<Track>().toExtend<SongLike>();
		expectTypeOf<SongRef>().toExtend<SongLike>();
		expectTypeOf<UsbTrack>().toExtend<SongLike>();
		expectTypeOf<RemovedSong>().toExtend<SongLike>();
		expectTypeOf<FileRemoval>().toExtend<SongLike>();
		expectTypeOf<NonNullable<EditHistoryEntry["song"]>>().toExtend<SongLike>();
	});
});

describe("songFacts", () => {
	it("gives a library song its own id for its cover", () => {
		const track = { id: 7, fileState: "here", title: "A", durationMs: 90_500 } as const;
		expect(songFacts(track)).toMatchObject({ trackId: 7, seconds: 90.5 });
	});

	it("gives a drive's song no library id, and reads its tempo", () => {
		const usb = { id: 3, title: "B", key: "", tempo: 12_450, durationSecs: 200 };
		expect(songFacts(usb)).toMatchObject({ trackId: null, bpm: 124.5, key: null, seconds: 200 });
	});

	it("names a song without a title by its file, else Untitled", () => {
		expect(songFacts({ title: "", path: "Festival/tool 1.mp3" }).title).toBe("tool 1.mp3");
		expect(songFacts({ title: null }).title).toBe("Untitled");
	});

	it("keeps a library id a song elsewhere carries", () => {
		expect(songFacts({ title: "C", trackId: 12, artist: null }).trackId).toBe(12);
	});
});
