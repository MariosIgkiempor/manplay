import { describe, expect, it } from "vitest";
import type { PlaylistChange, SongRef, UsbDiff, UsbOutputs } from "./api.ts";
import { copyLine, exportQuestion, exportSpace } from "./export-question.ts";
import { EMPTY_SELECTION } from "./export-selection.ts";
import { usbDiff } from "./usb-diff-fixture.ts";

const OUTPUTS: UsbOutputs = {
	...EMPTY_SELECTION.usbOutputs,
	serato: false,
	virtualDj: false,
};

const song: SongRef = {
	title: "",
	artist: "",
	album: "",
	bpm: null,
	key: null,
	durationSecs: null,
	trackId: 1,
	file: null,
};

const playlist = (
	change: PlaylistChange["change"],
	name: string,
	takenOut: SongRef[] = [],
): PlaylistChange => ({
	origin: { kind: "drive", id: 1, folders: [] },
	name,
	change,
	songs: [],
	takenOut,
	bytes: 0,
	copyBytes: 0,
});

const NO_REMOVALS = usbDiff().formatRemovals;

describe("exportQuestion", () => {
	it.each<{ what: string; diff: Partial<UsbDiff> }>([
		{ what: "changes nothing", diff: {} },
		{ what: "only adds", diff: { copySongs: 3, playlists: [playlist("added", "Warm-up")] } },
		{
			what: "keeps the drive's own",
			diff: { backsUp: true, playlists: [playlist("kept", "Old")] },
		},
	])("asks nothing when the export $what", ({ diff }) => {
		expect(exportQuestion(usbDiff(diff), OUTPUTS)).toBeNull();
	});

	it.each<{ diff: Partial<UsbDiff>; outputs?: Partial<UsbOutputs>; label: string; lost: string[] }>(
		[
			{
				diff: {
					delete: [song, song],
					deleteBytes: 2048,
					foldersRemoved: 1,
					playlists: [playlist("removed", "Old"), playlist("updated", "Warm-up", [song])],
				},
				outputs: { serato: true, virtualDj: true },
				label: "Export and delete 2 songs",
				lost: [
					"2 songs, 2 KB",
					"1 playlist and 1 folder, with their Serato crates and VirtualDJ lists",
					"1 song taken out of Warm-up",
				],
			},
			{
				diff: { playlists: [playlist("removed", "Old"), playlist("removed", "Older")] },
				label: "Export and remove 2 playlists",
				lost: ["2 playlists"],
			},
			{
				diff: {
					playlists: [playlist("updated", "A", [song]), playlist("updated", "B", [song, song])],
				},
				label: "Export and take out 3 songs",
				lost: ["3 songs taken out of 2 playlists"],
			},
			{
				diff: { formatRemovals: { ...NO_REMOVALS, oneLibrary: true } },
				label: "Export and remove the OneLibrary",
				lost: ["The OneLibrary, as its format is off"],
			},
			{
				diff: { formatRemovals: { ...NO_REMOVALS, deviceLibrary: true, oneLibrary: true } },
				label: "Export and remove the rekordbox library",
				lost: ["The rekordbox library, as its format is off"],
			},
			{
				diff: { formatRemovals: { ...NO_REMOVALS, playlistFolders: true } },
				label: "Export and remove the playlist folders",
				lost: ["The playlist folders, as Folders is off. Their songs go back to Contents"],
			},
		],
	)("$label", ({ diff, outputs, label, lost }) => {
		const question = exportQuestion(usbDiff(diff), { ...OUTPUTS, ...outputs });
		expect(question?.label).toBe(label);
		expect(question?.effects.filter((e) => e.tone === "lost").map((e) => e.what)).toEqual(lost);
	});

	it("says what is kept, and that deleted songs are not", () => {
		const question = exportQuestion(usbDiff({ delete: [song], backsUp: true }), OUTPUTS);
		expect(question?.effects.filter((e) => e.tone !== "lost")).toEqual([
			{ tone: "kept", what: "A copy of the drive's library, in PIONEER/manplay-backup" },
			{ tone: "warn", what: "Deleted songs are not backed up" },
		]);
	});

	it("warns of no lost files when only playlists go", () => {
		const question = exportQuestion(usbDiff({ playlists: [playlist("removed", "Old")] }), OUTPUTS);
		expect(question?.effects.map((e) => e.tone)).toEqual(["lost"]);
	});
});

describe("exportSpace", () => {
	it.each([
		{ free: 1000, fits: true, left: 800, missing: 0 },
		{ free: 250, fits: true, left: 50, missing: 0 },
		{ free: 249, fits: false, left: 49, missing: 1 },
	])("with $free bytes free", ({ free, ...space }) => {
		const diff = usbDiff({ copyBytes: 150, folderCopyBytes: 50, neededBytes: 250 });
		expect(exportSpace(diff, free)).toEqual({ adding: 200, ...space });
	});

	it("counts deleted songs as free afterwards, not as room to copy into", () => {
		const diff = usbDiff({ copyBytes: 200, neededBytes: 200, deleteBytes: 500 });
		expect(exportSpace(diff, 100)).toMatchObject({ fits: false, missing: 100 });
		expect(exportSpace(diff, 300).left).toBe(600);
	});
});

describe("copyLine", () => {
	it.each<{ diff: Partial<UsbDiff>; line: string }>([
		{ diff: {}, line: "Nothing to copy" },
		{ diff: { copySongs: 1, copyBytes: 1024 }, line: "1 song to copy, 1 KB" },
		{
			diff: { copySongs: 2, copyBytes: 1024, folderCopyBytes: 1024 },
			line: "2 songs to copy, 2 KB",
		},
		{ diff: { folderCopyBytes: 1024 }, line: "1 KB to copy into playlist folders" },
	])("$line", ({ diff, line }) => {
		expect(copyLine(usbDiff(diff))).toBe(line);
	});
});
