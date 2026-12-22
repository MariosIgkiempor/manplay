import { describe, expect, it } from "vitest";
import type { EditHistoryEntry } from "#/lib/api.ts";
import {
	blockEdits,
	changesOf,
	describeEdit,
	describeInBlock,
	formatValue,
	GROUP_GAP_SECONDS,
	groupEdits,
	subjectOf,
} from "#/lib/library-history.ts";

const LAPTOP = { id: "dev-b", name: "Laptop", here: false };
const STUDIO = { id: "dev-a", name: "Studio", here: true };

function entry(over: Partial<EditHistoryEntry>): EditHistoryEntry {
	return {
		n: 1,
		at: 1000,
		device: STUDIO,
		kind: "song_tags",
		item: "fp1",
		itemName: null,
		song: { audioFp: "fp1", trackId: 1, title: "Song", artist: "Artist" },
		field: "title",
		value: "New",
		previous: "Old",
		batch: null,
		setting: null,
		...over,
	};
}

describe("describeEdit", () => {
	it.each([
		["a song tag", entry({}), { label: "Title", from: "Old", to: "New", tone: "change" }],
		[
			"a library setting, in the words the backend gave",
			entry({
				kind: "library_setting",
				item: "key_format",
				song: null,
				field: "value",
				value: "camelot",
				previous: "musical",
				setting: { label: "Key notation", from: "Musical", to: "Camelot", tone: "change" },
			}),
			{ label: "Key notation", from: "Musical", to: "Camelot", tone: "change" },
		],
		[
			"a tag given an emoji",
			entry({
				kind: "tag",
				item: "t1",
				itemName: "Peak",
				song: null,
				field: "icon",
				previous: null,
				value: { kind: "emoji", emoji: "🔥" },
			}),
			{ label: "Icon of “Peak”", from: null, to: "🔥", tone: "change" },
		],
		[
			"a tag's symbol, from an older build, taken away",
			entry({
				kind: "tag",
				item: "t1",
				itemName: "Peak",
				song: null,
				field: "icon",
				previous: { kind: "symbol", symbol: "audio-lines" },
				value: null,
			}),
			{ label: "Icon of “Peak”", from: "🎶", to: "the name", tone: "change" },
		],
		[
			"a playlist's export name",
			entry({
				kind: "playlist",
				item: "p1",
				itemName: "Friday",
				song: null,
				field: "export_name",
				previous: "FRI",
				value: null,
			}),
			{ label: "Export name of “Friday”", from: "FRI", to: "its own name", tone: "change" },
		],
		[
			"a song tag that was empty",
			entry({ field: "genre", previous: null, value: "House" }),
			{ label: "Genre", from: null, to: "House", tone: "change" },
		],
		[
			"a cover",
			entry({ field: "cover", value: "abc.jpg" }),
			{ label: "Changed the cover", from: null, to: null, tone: "change" },
		],
		[
			"a song tagged",
			entry({
				kind: "track_tag",
				item: "t/fp1",
				itemName: "Deep",
				field: "present",
				value: true,
				previous: null,
			}),
			{ label: "Tagged with", tag: "Deep", from: null, to: null, tone: "add" },
		],
		[
			"a song tagged with a tag since deleted",
			entry({
				kind: "track_tag",
				item: "t/fp1",
				itemName: null,
				field: "present",
				value: true,
				previous: null,
			}),
			{ label: "Tagged with a deleted one", from: null, to: null, tone: "add" },
		],
		[
			"a song untagged",
			entry({
				kind: "track_tag",
				item: "t/fp1",
				itemName: "Deep",
				field: "present",
				value: false,
				previous: true,
			}),
			{ label: "Untagged from", tag: "Deep", from: null, to: null, tone: "remove" },
		],
		[
			"a song added to a playlist",
			entry({ kind: "playlist_track", itemName: "Warmup", field: "present", value: true }),
			{ label: "Added to the playlist “Warmup”", from: null, to: null, tone: "add" },
		],
		[
			"a song moved in a playlist",
			entry({ kind: "playlist_track", itemName: "Warmup", field: "pos", value: "a0" }),
			{ label: "Moved within the playlist “Warmup”", from: null, to: null, tone: "change" },
		],
		[
			"a tag made",
			entry({
				kind: "tag",
				song: null,
				itemName: "Deep",
				field: "name",
				value: "Deep",
				previous: null,
			}),
			{ label: "Made the tag “Deep”", from: null, to: null, tone: "add" },
		],
		[
			"a tag renamed",
			entry({
				kind: "tag",
				song: null,
				itemName: "Deeper",
				field: "name",
				value: "Deeper",
				previous: "Deep",
			}),
			{ label: "Renamed the tag", from: "Deep", to: "Deeper", tone: "change" },
		],
		[
			"a playlist deleted",
			entry({ kind: "playlist", song: null, itemName: "Warmup", field: "_delete", value: true }),
			{ label: "Deleted the playlist “Warmup”", from: null, to: null, tone: "remove" },
		],
		[
			"a playlist brought back",
			entry({ kind: "playlist", song: null, itemName: "Warmup", field: "_delete", value: false }),
			{ label: "Brought back the playlist “Warmup”", from: null, to: null, tone: "add" },
		],
		[
			"a smart playlist put in a folder",
			entry({
				kind: "smart_playlist",
				song: null,
				itemName: "House",
				field: "folder",
				value: "f1",
			}),
			{ label: "Put “House” in a folder", from: null, to: null, tone: "change" },
		],
		[
			"a folder taken out of the one it was in",
			entry({ kind: "smart_folder", song: null, itemName: "Sets", field: "parent", value: null }),
			{ label: "Took “Sets” out of its folder", from: null, to: null, tone: "change" },
		],
		[
			"a folder reordered",
			entry({ kind: "smart_folder", song: null, itemName: "Sets", field: "pos", value: "V" }),
			{ label: "Moved “Sets” up or down", from: null, to: null, tone: "change" },
		],
		[
			"a folder made",
			entry({ kind: "smart_folder", song: null, field: "name", value: "Sets", previous: null }),
			{ label: "Made the folder “Sets”", from: null, to: null, tone: "add" },
		],
		[
			"a BPM",
			entry({ kind: "analysis", field: "bpm", value: 124.5, previous: 62.25 }),
			{ label: "BPM", from: "62.25", to: "124.50", tone: "change" },
		],
		[
			"a pad set for the first time",
			entry({
				kind: "cues",
				field: "pad_2",
				value: { start: 32.4, name: "Drop", color: "#28e214" },
				previous: null,
			}),
			{ label: "Hot cue C", from: null, to: "0:32.400 “Drop”", tone: "change" },
		],
		[
			"a pad cleared",
			entry({
				kind: "cues",
				field: "pad_0",
				value: null,
				previous: { start: 1, name: "", color: "" },
			}),
			{ label: "Cleared hot cue A", from: null, to: null, tone: "remove" },
		],
		[
			"a pad given another colour",
			entry({
				kind: "cues",
				field: "pad_0",
				value: { start: 1, name: "", color: "#e62828" },
				previous: { start: 1, name: "", color: "#28e214" },
			}),
			{ label: "Changed the color of hot cue A", from: null, to: null, tone: "change" },
		],
		[
			"a start cue moved",
			entry({
				kind: "cues",
				field: "memory",
				value: [{ start: 2, name: "", color: "", main: true }],
				previous: [{ start: 1, name: "", color: "", main: true }],
			}),
			{ label: "Start cue", from: "0:01.000", to: "0:02.000", tone: "change" },
		],
		[
			"a start cue cleared",
			entry({
				kind: "cues",
				field: "memory",
				value: [],
				previous: [{ start: 1, name: "", color: "", main: true }],
			}),
			{ label: "Cleared the start cue", from: null, to: null, tone: "remove" },
		],
		[
			"a file moved",
			entry({ kind: "file", field: "path", value: "b/1.mp3", previous: "a/1.mp3" }),
			{ label: "File", from: "a/1.mp3", to: "b/1.mp3", tone: "change", path: true },
		],
		[
			"a file removed",
			entry({ kind: "file", field: "present", value: false }),
			{ label: "Removed from the library", from: null, to: null, tone: "remove" },
		],
		[
			"a kind this build does not know",
			entry({ kind: "lyrics", field: "text", value: "la", previous: null }),
			{ label: "lyrics text", from: null, to: "la", tone: "change" },
		],
	])("says what %s did", (_name, given, expected) => {
		expect(describeEdit(given)).toEqual(expected);
	});
});

describe("formatValue", () => {
	it.each([
		[null, "(empty)"],
		["", "(empty)"],
		[true, "yes"],
		[false, "no"],
		[1200, (1200).toLocaleString()],
		[0.5, "0.50"],
		[["a", "b"], "a, b"],
		[{ a: 1 }, '{"a":1}'],
	])("shows %j as %s", (value, expected) => {
		expect(formatValue(value)).toBe(expected);
	});
});

describe("subjectOf", () => {
	it.each([
		["a song", entry({}), "Song — Artist"],
		[
			"a song without an artist",
			entry({ song: { audioFp: "f", trackId: 1, title: "Song", artist: "" } }),
			"Song",
		],
		[
			"a song no longer here",
			entry({ song: { audioFp: "f", trackId: null, title: null, artist: null } }),
			"A song no longer in the library",
		],
		["a tag", entry({ kind: "tag", song: null, itemName: "Deep" }), "Deep"],
		["a tag gone", entry({ kind: "tag", song: null, itemName: null }), "Tags"],
	])("names %s", (_name, given, expected) => {
		expect(subjectOf(given)).toBe(expected);
	});
});

describe("groupEdits", () => {
	it("gathers one device's edits made together", () => {
		const groups = groupEdits([
			entry({ n: 5, at: 1000 }),
			entry({ n: 4, at: 1000 - GROUP_GAP_SECONDS }),
			entry({ n: 3, at: 1000 - GROUP_GAP_SECONDS - 10 }),
		]);
		expect(groups.map((g) => g.entries.map((e) => e.n))).toEqual([[5, 4], [3]]);
	});

	it.each([
		["another device", entry({ n: 4, device: LAPTOP })],
		["another sync", entry({ n: 4, batch: 7 })],
	])("starts a new moment for %s", (_name, next) => {
		expect(groupEdits([entry({ n: 5 }), next])).toHaveLength(2);
	});

	it("keeps one sync's edits together however far apart they were made", () => {
		const groups = groupEdits([
			entry({ n: 5, at: 5000, batch: 9, device: LAPTOP }),
			entry({ n: 4, at: 1000, batch: 9, device: LAPTOP }),
		]);
		expect(groups).toHaveLength(1);
	});
});

function member(n: number, fp: string, over: Partial<EditHistoryEntry> = {}): EditHistoryEntry {
	return entry({
		n,
		kind: "playlist_track",
		item: `p1/${fp}`,
		itemName: "Warmup",
		song: { audioFp: fp, trackId: n, title: `Song ${n}`, artist: "Artist" },
		field: "present",
		value: true,
		previous: null,
		...over,
	});
}

describe("blockEdits", () => {
	it("gathers a song's edits under the song", () => {
		const blocks = blockEdits([entry({ n: 2 }), entry({ n: 1, field: "genre" })]);
		expect(blocks).toEqual([
			expect.objectContaining({ kind: "song", title: "Song — Artist", trackId: 1 }),
		]);
		expect(blocks[0]?.edits.map((e) => e.n)).toEqual([2, 1]);
	});

	it("gathers songs put in a playlist into one line under the playlist", () => {
		const made = entry({
			n: 4,
			kind: "playlist",
			item: "p1",
			itemName: "Warmup",
			song: null,
			field: "name",
			value: "Warmup",
			previous: null,
		});
		const [block] = blockEdits([
			made,
			member(3, "a"),
			member(2, "b"),
			member(1, "c", { value: false }),
		]);
		expect(block).toMatchObject({ kind: "item", itemKind: "playlist", title: "Warmup" });
		if (block?.kind !== "item") {
			throw new Error("expected the playlist");
		}
		expect(block.edits.map((e) => e.n)).toEqual([4]);
		expect(block.songs.map((run) => [run.label, run.tone, run.songs.length])).toEqual([
			["Added 2 songs", "add", 2],
			["Took out 1 song", "remove", 1],
		]);
	});

	it.each([
		["tagged", "track_tag", "present", true, "Tagged", ""],
		["untagged", "track_tag", "present", false, "Untagged", ""],
		["added", "playlist_track", "present", true, "Added", ""],
		["taken out", "playlist_track", "present", false, "Took out", ""],
		["moved", "playlist_track", "pos", 3, "Moved", "within it"],
	])("words songs %s", (_name, kind, field, value, verb, after) => {
		const [block] = blockEdits([member(1, "a", { kind, field, value })]);
		expect(block?.kind === "item" && block.songs[0]).toMatchObject({ verb, after });
	});

	it("names a deleted playlist that is no longer named", () => {
		const [block] = blockEdits([member(1, "a", { itemName: null })]);
		expect(block?.title).toBe("A deleted playlist");
	});

	it.each([
		["a tag's", { kind: "track_tag", itemName: "Genre/House" }, "Genre/House"],
		["a deleted tag's", { kind: "track_tag", itemName: null }, null],
		["a playlist's", {}, null],
	])("gives %s heading the tag to name", (_name, over, tag) => {
		const [block] = blockEdits([member(1, "a", over)]);
		expect(block?.kind === "item" && block.tag).toBe(tag);
	});
});

describe("describeInBlock", () => {
	it.each([
		[
			"a new tag",
			entry({ kind: "tag", song: null, field: "name", value: "Deep", previous: null }),
			"New tag",
		],
		["a rename", entry({ kind: "tag", song: null, field: "name" }), "Name"],
		[
			"a deletion",
			entry({ kind: "playlist", song: null, field: "_delete", value: true }),
			"Deleted the playlist",
		],
		[
			"other branches",
			entry({ kind: "smart_folder", song: null, field: "group_by", value: ["t1"] }),
			"Changed what it groups by",
		],
		[
			"a Tag Database value",
			entry({ kind: "tag_custom", item: "Dub", song: null, field: "present", value: true }),
			"Put in “Dub”",
		],
		["a song's own edit", entry({}), "Title"],
	])("words %s without naming what the heading names", (_name, given, label) => {
		expect(describeInBlock(given).label).toBe(label);
	});
});

describe("analysis flags", () => {
	it.each([
		["bpm_hand", true, "Set the BPM by hand"],
		["bpm_hand", false, "BPM back to the analyzed one"],
		["grid_edited", true, "Edited the beat grid"],
	])("words %s turned %s", (field, value, label) => {
		const said = describeEdit(entry({ kind: "analysis", field, value }));
		expect(said).toEqual({ label, from: null, to: null, tone: "change" });
	});
});

describe("changesOf", () => {
	it("shows a changed tag as the review's field diff, list tags by value", () => {
		const { fields, said, moves } = changesOf([
			entry({ field: "genre", previous: "House", value: "House; Deep" }),
		]);
		expect(fields).toEqual([
			{
				field: "genre",
				parts: [
					{ kind: "kept", value: "House" },
					{ kind: "added", value: "Deep" },
				],
			},
		]);
		expect([said, moves]).toEqual([[], []]);
	});

	it("joins one field's edits into one change, from the oldest value to the newest", () => {
		const { fields } = changesOf([
			entry({ n: 2, field: "title", previous: "B", value: "C" }),
			entry({ n: 1, field: "title", previous: "A", value: "B" }),
		]);
		expect(fields).toEqual([{ field: "title", parts: [{ kind: "renamed", from: "A", to: "C" }] }]);
	});

	it("names analysis values by their label", () => {
		const { fields } = changesOf([
			entry({ kind: "analysis", field: "bpm", previous: 62, value: 124 }),
		]);
		expect(fields).toEqual([{ field: "BPM", parts: [{ kind: "renamed", from: "62", to: "124" }] }]);
	});

	it("shows a library setting in its words, not its stored code", () => {
		const { fields } = changesOf([
			entry({
				kind: "library_setting",
				item: "key_format",
				song: null,
				field: "value",
				value: "camelot",
				previous: "musical",
				setting: { label: "Key notation", from: "Musical", to: "Camelot", tone: "change" },
			}),
		]);
		expect(fields).toEqual([
			{ field: "Key notation", parts: [{ kind: "renamed", from: "Musical", to: "Camelot" }] },
		]);
	});

	it("shows a file moved as a move", () => {
		const { moves, fields } = changesOf([
			entry({ n: 7, kind: "file", field: "path", previous: "a/1.mp3", value: "b/c/1.mp3" }),
		]);
		expect(moves).toEqual([{ key: "7", from: ["a", "1.mp3"], to: ["b", "c", "1.mp3"] }]);
		expect(fields).toEqual([]);
	});

	it("keeps edits said in words as words", () => {
		const { said, fields } = changesOf([
			entry({ kind: "analysis", field: "bpm_hand", previous: false, value: true }),
		]);
		expect(said.map((s) => s.said.label)).toEqual(["Set the BPM by hand"]);
		expect(fields).toEqual([]);
	});
});

describe("changesOf cues", () => {
	it("shows a moved pad as its times, from the first edit's to the last's", () => {
		const at = (start: number) => ({ start, name: "", color: "" });
		const moved = (n: number, previous: number, value: number) =>
			entry({ n, kind: "cues", field: "pad_0", previous: at(previous), value: at(value) });
		expect(changesOf([moved(2, 2, 3), moved(1, 1, 2)]).fields).toEqual([
			{ field: "Hot cue A", parts: [{ kind: "renamed", from: "0:01.000", to: "0:03.000" }] },
		]);
	});
});
