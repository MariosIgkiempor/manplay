import { describe, expect, it } from "vitest";
import type { RuleRow, SmartRules, Track } from "#/lib/api.ts";
import shared from "#/lib/filter-cases.json" with { type: "json" };
import {
	FIELDS,
	type FieldId,
	filterByRules,
	placeOf,
	type TestId,
	withField,
	withTest,
} from "#/lib/filter-rules.ts";

/** A song of the shared cases. */
interface Song {
	id: number;
	tags: string[];
	artist: string;
	album: string;
	genre: string;
	key: string | null;
	bpm: number | null;
	year: string;
	analyzed: boolean;
	addedAt: number;
}

/** A song of the shared cases as the app holds it. */
function trackOf(song: Song): Track {
	return {
		id: song.id,
		path: `/m/${song.id}`,
		artist: song.artist,
		album: song.album,
		title: `Song ${song.id}`,
		size: 1,
		tags: song.tags,
		syncedCount: 0,
		fields: { genre: song.genre, year: song.year },
		durationMs: null,
		bitrate: null,
		sampleRate: null,
		bpm: song.bpm,
		key: song.key,
		analyzed: song.analyzed,
		edited: { bpm: false, key: false, grid: false },
		addedAt: song.addedAt,
		fileState: "here",
		kept: false,
	};
}

const songs: Song[] = shared.songs;
const tracks = songs.map(trackOf);

describe("the shared cases", () => {
	it.each(shared.cases)("$name", (c) => {
		const now = "now" in c && typeof c.now === "number" ? c.now : 0;
		const picked = filterByRules(tracks, c.rules as SmartRules, now).map((t) => t.id);
		expect(picked).toEqual(c.expect);
	});
});

describe("choices the Rust matcher shares", () => {
	const song = (fields: Record<string, string>, tags: string[] = []): Track => ({
		...trackOf({ ...(songs[0] as Song), tags }),
		fields,
	});
	const picks = (row: RuleRow, t: Track) =>
		filterByRules([t], { match: "all", rows: [row] }, 0).length === 1;

	it("splits genre into names like artist, trimmed and ignoring case", () => {
		const garage = song({ genre: "House; Garage" });
		expect(picks({ kind: "names", field: "genre", names: ["garage"], not: false }, garage)).toBe(
			true,
		);
		expect(picks({ kind: "names", field: "genre", names: [" GARAGE "], not: false }, garage)).toBe(
			true,
		);
		expect(picks({ kind: "names", field: "genre", names: ["garage"], not: true }, garage)).toBe(
			false,
		);
	});

	it("reads a year only from four digits at its start, and any other text as set", () => {
		const odd = song({ year: "  '99" });
		expect(picks({ kind: "range", field: "year", min: 0, max: null }, odd)).toBe(false);
		expect(picks({ kind: "empty", field: "year", empty: false }, odd)).toBe(true);
		expect(
			picks({ kind: "range", field: "year", min: 2020, max: 2020 }, song({ year: " 2020 " })),
		).toBe(true);
	});

	it("leaves out the tags below only for a tag only entry spelled the same", () => {
		const t = song({}, ["Genre/House/Deep"]);
		const row = (tagOnly: string[]): RuleRow => ({
			kind: "tags",
			match: "any",
			tags: ["Genre/House"],
			tagOnly,
		});
		expect(picks(row(["Genre/House"]), t)).toBe(false);
		expect(picks(row(["genre/house"]), t)).toBe(true);
	});
});

describe("the builder's fields and tests", () => {
	const places = Object.values(FIELDS).flatMap((f) =>
		f.tests.map((t) => ({ field: f.id, test: t.id, row: t.row(null, new Date(2026, 11, 20)) })),
	);

	it.each(places)("$field $test makes a row read back as itself", ({ field, test, row }) => {
		expect(placeOf(row)).toEqual({ field, test });
	});

	it("keeps the value when only the test changes", () => {
		const house: RuleRow = { kind: "tags", match: "any", tags: ["House"], tagOnly: ["House"] };
		expect(withTest(house, "none")).toEqual({ ...house, match: "none" });
		const bicep: RuleRow = { kind: "names", field: "artist", names: ["Bicep"], not: false };
		expect(withTest(bicep, "isNot")).toEqual({ ...bicep, not: true });
		const after: RuleRow = { kind: "added", when: { kind: "after", date: 1000 } };
		expect(withTest(after, "before")).toEqual({
			kind: "added",
			when: { kind: "before", date: 1000 },
		});
	});

	it.each<{ from: RuleRow; to: FieldId; test: TestId }>([
		{
			from: { kind: "names", field: "genre", names: ["House"], not: true },
			to: "key",
			test: "isNot",
		},
		{ from: { kind: "empty", field: "genre", empty: true }, to: "bpm", test: "empty" },
		{ from: { kind: "tags", match: "none", tags: ["x"], tagOnly: [] }, to: "artist", test: "is" },
	])("keeps the test across fields when it can: $to $test", ({ from, to, test }) => {
		const row = withField(from, to);
		expect(placeOf(row)).toEqual({ field: to, test });
		expect(JSON.stringify(row)).not.toContain("House");
	});
});
