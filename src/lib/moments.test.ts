import { describe, expect, it } from "vitest";
import type { EditHistoryEntry } from "#/lib/api.ts";
import { editMoments, editRows, SITTING_GAP_SECONDS } from "#/lib/library-history.ts";
import type { ChangeRow, Detail } from "#/lib/moments.ts";
import { countChanges, gatherAlike } from "#/lib/moments.ts";

const LAPTOP = { id: "dev-b", name: "Laptop", here: false };
const TOUR = { id: "dev-c", name: "Tour", here: false };
const STUDIO = { id: "dev-a", name: "Studio", here: true };

/** Noon on a day in local time, so a few minutes either way stay on it. */
const NOON = new Date(2026, 11, 6, 12).getTime() / 1000;

function entry(over: Partial<EditHistoryEntry> = {}): EditHistoryEntry {
	return {
		n: 1,
		at: NOON,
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

/** An edit to song `n`. */
const onSong = (n: number, over: Partial<EditHistoryEntry> = {}) =>
	entry({
		n,
		item: `fp${n}`,
		song: { audioFp: `fp${n}`, trackId: n, title: `Song ${n}`, artist: "Artist" },
		...over,
	});

/** Song `n` put in the playlist, or taken out of it. */
const inPlaylist = (n: number, over: Partial<EditHistoryEntry> = {}) =>
	onSong(n, {
		kind: "playlist_track",
		item: `p1/fp${n}`,
		itemName: "Warmup",
		field: "present",
		value: true,
		previous: null,
		...over,
	});

const onItem = (kind: string, over: Partial<EditHistoryEntry> = {}) =>
	entry({ kind, item: "i1", itemName: "Deep", song: null, ...over });

function onlyRow(entries: readonly EditHistoryEntry[]): ChangeRow {
	const [row, ...more] = editRows(entries);
	if (row === undefined || more.length > 0) {
		throw new Error(`expected one row, got ${more.length + (row ? 1 : 0)}`);
	}
	return row;
}

const value = (field: string, change: object): Detail =>
	({ kind: "value", field, change }) as Detail;

const cue = (start: number, over: object = {}) => ({ start, name: "", color: "", ...over });
const pad = (slot: number, start: number, over: object = {}) => ({
	slot,
	start,
	name: "",
	color: "",
	main: false,
	...over,
});

describe("an edit as a detail", () => {
	it.each<[string, Partial<EditHistoryEntry>, Detail]>([
		["a text tag", {}, value("Title", { type: "text", was: "Old", now: "New" })],
		[
			"a genre next to another word",
			{ field: "genre", previous: "House", value: "Deep House" },
			value("Genre", { type: "names", was: ["House"], now: ["Deep House"] }),
		],
		[
			"a list tag that gained a name",
			{ field: "artist", previous: "A", value: "A; B" },
			value("Artist", { type: "names", was: ["A"], now: ["A", "B"] }),
		],
		[
			"a tag put in where it was empty",
			{ field: "label", previous: null, value: "Low Tide" },
			value("Label", { type: "text", was: null, now: "Low Tide" }),
		],
		[
			"a tag cleared",
			{ field: "label", previous: "Low Tide", value: "" },
			value("Label", { type: "text", was: "Low Tide", now: null }),
		],
		[
			"a year",
			{ field: "year", previous: "2023", value: "2024" },
			value("Year / date", { type: "figure", was: "2023", now: "2024" }),
		],
		[
			"a new cover",
			{ field: "cover", value: "abc.jpg" },
			value("Cover", { type: "cover", now: "picture", trackId: 1 }),
		],
		[
			"a cover taken away",
			{ field: "cover", previous: "abc.jpg", value: null },
			value("Cover", { type: "cover", now: "none", trackId: 1 }),
		],
		[
			"a BPM",
			{ kind: "analysis", field: "bpm", previous: 62.25, value: 124 },
			value("BPM", { type: "figure", was: "62.3", now: "124" }),
		],
		[
			"a key",
			{ kind: "analysis", field: "key", previous: "Am", value: "Em" },
			value("Key", { type: "key", was: "Am", now: "Em" }),
		],
		[
			"a pad set for the first time",
			{ kind: "cues", field: "pad_2", previous: null, value: cue(32.4, { name: "Drop" }) },
			value("Cues", { type: "cues", was: [], now: [pad(2, 32.4, { name: "Drop" })] }),
		],
		[
			"a pad cleared",
			{ kind: "cues", field: "pad_0", previous: cue(1), value: null },
			value("Cues", { type: "cues", was: [pad(0, 1)], now: [] }),
		],
		[
			"a start cue moved",
			{
				kind: "cues",
				field: "memory",
				previous: [cue(1, { main: true })],
				value: [cue(2, { main: true })],
			},
			value("Cues", {
				type: "cues",
				was: [{ ...pad(0, 1), slot: null, main: true }],
				now: [{ ...pad(0, 2), slot: null, main: true }],
			}),
		],
		[
			"a file moved",
			{ kind: "file", field: "path", previous: "a/1.mp3", value: "b/c/1.mp3" },
			value("Folder", { type: "folder", was: ["a"], now: ["b", "c"] }),
		],
		[
			"a file renamed",
			{ kind: "file", field: "path", previous: "a/1.mp3", value: "a/2.mp3" },
			value("File name", { type: "fileName", was: "1.mp3", now: "2.mp3" }),
		],
		[
			"a file removed",
			{ kind: "file", field: "present", previous: true, value: false },
			{ kind: "item", op: "remove", words: "Removed from the library" },
		],
		[
			"one song untagged",
			{ kind: "track_tag", item: "t/fp1", itemName: "Peak", field: "present", value: false },
			value("Tags", { type: "tags", was: ["Peak"], now: [] }),
		],
		[
			"one song put in a deleted tag",
			{ kind: "track_tag", item: "t/fp1", itemName: null, field: "present", value: true },
			value("Tags", { type: "tags", was: [], now: [null] }),
		],
		[
			"one song put in a playlist",
			{ kind: "playlist_track", item: "p/fp1", itemName: "Warmup", field: "present", value: true },
			value("Playlists", { type: "playlists", was: [], now: ["Warmup"] }),
		],
		[
			"a kind this build does not know",
			{ kind: "lyrics", field: "text", previous: null, value: "la" },
			value("lyrics text", { type: "text", was: null, now: "la" }),
		],
	])("shows %s", (_name, over, detail) => {
		expect(onlyRow([entry(over)]).details).toEqual([detail]);
	});

	it.each<[string, string, Partial<EditHistoryEntry>, Detail]>([
		[
			"a tag made",
			"tag",
			{ field: "name", previous: null, value: "Deep" },
			{ kind: "item", op: "add", words: "New tag" },
		],
		[
			"a tag renamed",
			"tag",
			{ field: "name", previous: "Deep", value: "Deeper" },
			value("Name", { type: "text", was: "Deep", now: "Deeper" }),
		],
		[
			"a playlist deleted",
			"playlist",
			{ field: "_delete", value: true },
			{ kind: "item", op: "remove", words: "Deleted" },
		],
		[
			"a playlist brought back",
			"playlist",
			{ field: "_delete", value: false },
			{ kind: "item", op: "add", words: "Restored" },
		],
		[
			"an emoji given",
			"tag",
			{ field: "icon", previous: null, value: { kind: "emoji", emoji: "🔥" } },
			value("Icon", { type: "text", was: null, now: "🔥" }),
		],
		[
			"a symbol from an older build taken away",
			"tag",
			{ field: "icon", previous: { kind: "symbol", symbol: "audio-lines" }, value: null },
			value("Icon", { type: "text", was: "🎶", now: null }),
		],
		[
			"an export name taken away",
			"playlist",
			{ field: "export_name", previous: "FRI", value: null },
			value("Export name", { type: "text", was: "FRI", now: null }),
		],
		[
			"a smart playlist taken out of its folder",
			"smart_playlist",
			{ field: "folder", previous: "f1", value: null },
			{ kind: "note", field: "Folder", text: "Taken out" },
		],
		[
			"rules, whose old and new are not worth reading",
			"smart_playlist",
			{ field: "rules", previous: {}, value: { all: [] } },
			{ kind: "note", field: "Rules", text: "Changed" },
		],
	])("shows %s", (_name, kind, over, detail) => {
		expect(onlyRow([onItem(kind, over)]).details).toEqual([detail]);
	});

	it("shows a library setting in the words the backend gave", () => {
		const setting = { label: "Key notation", from: "Musical", to: "Camelot", tone: "change" };
		const row = onlyRow([
			onItem("library_setting", {
				item: "key_format",
				field: "value",
				previous: "musical",
				value: "camelot",
				setting: { ...setting, tone: "change" },
			}),
		]);
		expect(row.subject).toMatchObject({ itemKind: "library_setting", name: "Library settings" });
		expect(row.details).toEqual([
			value("Key notation", { type: "text", was: "Musical", now: "Camelot" }),
		]);
	});

	it("never reads a value taken out of the metadata as replaced by one put in", () => {
		const row = onlyRow([
			onItem("tag_custom", { n: 2, item: "genre/Dub", field: "present", value: true }),
			onItem("tag_custom", { n: 1, item: "genre/Dubstep", field: "present", value: false }),
		]);
		expect(row.details).toEqual([
			value("Genre", { type: "names", was: [], now: ["Dub"] }),
			value("Genre", { type: "names", was: ["Dubstep"], now: [] }),
		]);
	});
});

describe("one field edited twice", () => {
	it("keeps the first old value and the last new one", () => {
		expect(
			onlyRow([
				entry({ n: 2, previous: "B", value: "C" }),
				entry({ n: 1, previous: "A", value: "B" }),
			]).details,
		).toEqual([value("Title", { type: "text", was: "A", now: "C" })]);
	});

	it("says a value that was put back changed, and shows no old and new", () => {
		expect(
			onlyRow([
				entry({ n: 2, previous: "B", value: "A" }),
				entry({ n: 1, previous: "A", value: "B" }),
			]).details,
		).toEqual([{ kind: "note", field: "Title", text: "Changed and put back" }]);
	});
});

describe("how an analysis value was set", () => {
	const bpm = entry({ n: 2, kind: "analysis", field: "bpm", previous: 62, value: 124 });
	it.each([
		["bpm_hand", true, "hand"],
		["bpm_edited", true, "hand"],
		["bpm_hand", false, "analysis"],
	])("joins %s %s to the BPM", (field, on, setBy) => {
		const flag = entry({ n: 1, kind: "analysis", field, previous: !on, value: on });
		expect(onlyRow([bpm, flag]).details).toEqual([
			{ ...value("BPM", { type: "figure", was: "62", now: "124" }), setBy },
		]);
	});

	it.each([
		["bpm_hand", true, "BPM", "Set by hand"],
		["key_hand", false, "Key", "As analyzed"],
		["grid_edited", true, "Beat grid", "Set by hand"],
	])("says %s %s on its own", (field, on, name, text) => {
		const flag = entry({ kind: "analysis", field, previous: !on, value: on });
		expect(onlyRow([flag]).details).toEqual([{ kind: "note", field: name, text }]);
	});
});

describe("songs in a tag or playlist", () => {
	it("tells of several under the playlist, with their count", () => {
		const row = onlyRow([
			onItem("playlist", {
				n: 5,
				item: "p1",
				itemName: "Warmup",
				field: "name",
				previous: null,
				value: "Warmup",
			}),
			inPlaylist(3),
			inPlaylist(2),
			inPlaylist(1, { value: false, previous: true }),
		]);
		expect(row).toMatchObject({ op: "add", subject: { itemKind: "playlist", name: "Warmup" } });
		expect(row.details).toMatchObject([
			{ kind: "item", words: "New playlist" },
			{
				kind: "held",
				counts: [
					{ op: "add", n: 2 },
					{ op: "remove", n: 1 },
				],
			},
		]);
	});

	it("does not count a new song's place in the playlist as a move", () => {
		const place = inPlaylist(2, { n: 9, field: "pos", value: "a0" });
		const [detail] = onlyRow([place, inPlaylist(2), inPlaylist(1)]).details;
		expect(detail).toMatchObject({ kind: "held", counts: [{ op: "add", n: 2 }] });
	});

	it("shows one song moved in its playlist under the playlist", () => {
		const row = onlyRow([inPlaylist(1, { field: "pos", previous: "a0", value: "b0" })]);
		expect(row.subject).toMatchObject({ kind: "item", name: "Warmup" });
		expect(row.details).toMatchObject([{ counts: [{ op: "move", n: 1, after: "in it" }] }]);
	});

	it("joins one song's tag to the song's other edits", () => {
		const tagged = entry({ kind: "track_tag", item: "t/fp1", itemName: "Peak", field: "present" });
		const row = onlyRow([{ ...tagged, value: true, previous: null }, entry({ n: 2 })]);
		expect(row.subject.kind).toBe("song");
		expect(row.details.map((detail) => detail.kind === "value" && detail.field)).toEqual([
			"Title",
			"Tags",
		]);
	});
});

describe("subjects that changed alike", () => {
	const labelled = (count: number) =>
		Array.from({ length: count }, (_, i) =>
			onSong(i + 1, { field: "label", previous: null, value: "Low Tide" }),
		);

	it.each([
		[1, 1],
		[2, 2],
		[3, 1],
		[12, 1],
	])("makes %i songs with the same change into %i rows", (songs, rows) => {
		expect(editRows(labelled(songs))).toHaveLength(rows);
	});

	it("keeps every song in the one row, and counts each", () => {
		const rows = editRows([...labelled(12), onSong(20)]);
		expect(rows[0]?.subject).toMatchObject({ kind: "alike", rows: { length: 12 } });
		expect(countChanges(rows)).toEqual([{ op: "change", n: 13 }]);
	});

	it("gathers new covers without showing one song's picture for all", () => {
		const covers = [1, 2, 3].map((n) => onSong(n, { field: "cover", value: `${n}.jpg` }));
		expect(onlyRow(covers).details).toEqual([
			value("Cover", { type: "cover", now: "picture", trackId: null }),
		]);
	});

	it("keeps apart subjects of different kinds", () => {
		const gone = (kind: string, item: string) =>
			onItem(kind, { item, field: "_delete", value: true, previous: null });
		const rows = editRows([gone("tag", "1"), gone("tag", "2"), gone("playlist", "3")]);
		expect(gatherAlike(rows)).toHaveLength(3);
	});
});

describe("editMoments", () => {
	const spans = (entries: readonly EditHistoryEntry[]) =>
		editMoments(entries).map((moment) => countChanges(moment.rows)[0]?.n);

	it.each([
		["just under ten minutes apart", SITTING_GAP_SECONDS - 1, 1],
		["ten minutes apart", SITTING_GAP_SECONDS, 2],
	])("gathers edits %s", (_name, gap, moments) => {
		expect(editMoments([onSong(2, { at: NOON }), onSong(1, { at: NOON - gap })])).toHaveLength(
			moments,
		);
	});

	it("measures the gap from the edit before, so a long sitting stays one", () => {
		const step = SITTING_GAP_SECONDS - 60;
		const entries = [0, 1, 2, 3].map((i) => onSong(9 - i, { at: NOON - i * step, value: `${i}` }));
		expect(spans(entries)).toEqual([4]);
	});

	it("starts again after midnight", () => {
		const midnight = new Date(2026, 11, 6).getTime() / 1000;
		expect(
			editMoments([onSong(2, { at: midnight + 30 }), onSong(1, { at: midnight - 30 })]),
		).toHaveLength(2);
	});

	it("goes on with a sitting a sync came in during", () => {
		const moments = editMoments([
			onSong(3, { at: NOON }),
			onSong(2, { at: NOON - 100, device: LAPTOP, batch: 7 }),
			onSong(1, { at: NOON - 200 }),
		]);
		expect(moments.map((moment) => [moment.batch, moment.rows.length])).toEqual([
			[null, 2],
			[7, 1],
		]);
	});

	it("keeps one sync together however far apart its edits were made, with every device", () => {
		const [moment, ...others] = editMoments([
			onSong(5, { at: 5000, batch: 9, device: LAPTOP }),
			onSong(4, { at: 1000, batch: 9, device: TOUR }),
		]);
		expect(others).toEqual([]);
		expect(moment?.route).toEqual({
			kind: "between",
			from: {
				kind: "devices",
				devices: [
					{ name: "Laptop", here: false },
					{ name: "Tour", here: false },
				],
			},
			to: { kind: "here" },
			direction: "out",
		});
	});

	it("puts the latest first, though a sync brings in edits made before", () => {
		const moments = editMoments([
			onSong(2, { at: NOON - 5000, batch: 3, device: LAPTOP }),
			onSong(1, { at: NOON }),
		]);
		expect(moments.map((moment) => moment.batch)).toEqual([null, 3]);
	});
});

describe("something put in and taken out in one sitting", () => {
	const note = (field: string) => ({ kind: "note", field, text: "Changed and put back" });
	/** The same thing's `present`, edited twice: `first`, then `last`. */
	const twice = (
		over: Partial<EditHistoryEntry>,
		before: boolean | null,
		first: boolean,
		last: boolean,
	) => [
		entry({ field: "present", ...over, n: 2, previous: first, value: last }),
		entry({ field: "present", ...over, n: 1, previous: before, value: first }),
	];
	const TAG = { kind: "track_tag", item: "t1/fp", itemName: "Deep" };

	it.each<[string, Partial<EditHistoryEntry>, boolean | null, boolean, string]>([
		["a tag the log had never seen on the song", TAG, null, true, "Tags"],
		["a tag the song did not have", TAG, false, true, "Tags"],
		["a tag the song had", TAG, true, false, "Tags"],
		["a tag the song had, though the log did not know", TAG, null, false, "Tags"],
		[
			"a playlist",
			{ kind: "playlist_track", item: "p1/fp", itemName: "Warmup" },
			null,
			true,
			"Playlists",
		],
		[
			"a metadata value",
			{ kind: "tag_custom", item: "genre/House", song: null },
			null,
			true,
			"Values",
		],
		["the song's own file", { kind: "file" }, true, false, "File"],
	])("is no change: %s", (_name, over, before, first, field) => {
		const row = onlyRow(twice(over, before, first, !first));
		expect(row.details).toEqual([note(field)]);
	});

	it("still says a tag taken off that the log had not seen put on", () => {
		const off = entry({ ...TAG, field: "present", previous: null, value: false });
		expect(onlyRow([off]).details).toEqual([
			value("Tags", { type: "tags", was: ["Deep"], now: [] }),
		]);
	});
});

describe("a tag whose spaces alone changed", () => {
	it("does not say it was put back", () => {
		expect(onlyRow([entry({ previous: "Deep ", value: "Deep" })]).details).toEqual([
			{ kind: "note", field: "Title", text: "Only spaces changed" },
		]);
	});
});
