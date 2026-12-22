import type { AddedRule, RuleRow, SmartRules, Track } from "#/lib/api.ts";
import { splitNames } from "#/lib/names.ts";
import { trackHasTag } from "#/lib/tag-tree.ts";
import { fieldOf } from "#/lib/track-fields.ts";

/**
 * The rules search and smart playlists share (`docs/plans/filter-builder.md`): which songs a
 * set of rows picks, and the table of fields and tests the filter builder offers. The Rust
 * matcher (`smart.rs`) runs the same cases (`filter-cases.json`).
 */

export type TagsRow = Extract<RuleRow, { kind: "tags" }>;
export type NamesRow = Extract<RuleRow, { kind: "names" }>;
export type RangeRow = Extract<RuleRow, { kind: "range" }>;
export type AddedRow = Extract<RuleRow, { kind: "added" }>;
export type EmptyRow = Extract<RuleRow, { kind: "empty" }>;

export type TagMatch = TagsRow["match"];
export type NamesField = NamesRow["field"];
export type RangeField = RangeRow["field"];
export type EmptyField = EmptyRow["field"];
export type Match = SmartRules["match"];

const DAY = 86_400;
const UNIT_DAYS = { days: 1, weeks: 7, months: 30 } as const;

/** A value that is set: an empty string counts as missing. */
const present = (value: string | null): string[] =>
	value === null || value.trim() === "" ? [] : [value];

/** The first four digits of the year tag (`2019-05-01` is 2019); null without them. */
export function yearOf(track: Track): number | null {
	const digits = /^\d{4}/.exec(fieldOf(track, "year").trim());
	return digits ? Number(digits[0]) : null;
}

/** The values a names row compares, per field: artist and genre are lists, the others one value. */
export const NAMES_OF: Record<NamesField, (track: Track) => string[]> = {
	artist: (t) => splitNames(t.artist),
	album: (t) => present(t.album),
	genre: (t) => splitNames(fieldOf(t, "genre")),
	key: (t) => present(t.key),
};

const NUMBER_OF: Record<RangeField, (track: Track) => number | null> = {
	bpm: (t) => t.bpm,
	year: yearOf,
};

const MISSING: Record<EmptyField, (track: Track) => boolean> = {
	tags: (t) => t.tags.length === 0,
	genre: (t) => NAMES_OF.genre(t).length === 0,
	key: (t) => NAMES_OF.key(t).length === 0,
	bpm: (t) => t.bpm === null,
	year: (t) => present(fieldOf(t, "year")).length === 0,
	analysis: (t) => !t.analyzed,
};

/** Whether a row asks anything of a song: one with nothing filled in is left out. */
export function asks(row: RuleRow): boolean {
	switch (row.kind) {
		case "tags":
			return row.tags.length > 0;
		case "names":
			return row.names.length > 0;
		case "range":
			return row.min !== null || row.max !== null;
		case "added":
		case "empty":
			return true;
	}
}

/** A tag entry named in `tagOnly`, spelled the same, leaves out the tags below it. */
function hasRuleTag(track: Track, row: TagsRow, tag: string): boolean {
	return trackHasTag(track, tag, row.tagOnly.includes(tag) ? "tagOnly" : "withSubtags");
}

/** How names compare: trimmed, ignoring case. */
const nameKey = (name: string) => name.trim().toLowerCase();

function addedMatches(addedAt: number, when: AddedRule, now: number): boolean {
	switch (when.kind) {
		case "after":
			return addedAt >= when.date;
		case "before":
			return addedAt < when.date;
		case "within":
			return addedAt >= now - when.amount * UNIT_DAYS[when.unit] * DAY;
	}
}

/** Whether `track` passes one row. `now` is Unix seconds, for "added in the last". */
export function matchRow(row: RuleRow, track: Track, now: number): boolean {
	switch (row.kind) {
		case "tags": {
			const has = (tag: string) => hasRuleTag(track, row, tag);
			return row.match === "all"
				? row.tags.every(has)
				: row.match === "any"
					? row.tags.some(has)
					: !row.tags.some(has);
		}
		case "names": {
			const wanted = new Set(row.names.map(nameKey));
			const has = NAMES_OF[row.field](track).some((n) => wanted.has(nameKey(n)));
			return has !== row.not;
		}
		case "range": {
			const value = NUMBER_OF[row.field](track);
			return (
				value !== null &&
				(row.min === null || value >= row.min) &&
				(row.max === null || value <= row.max)
			);
		}
		case "added":
			return addedMatches(track.addedAt, row.when, now);
		case "empty":
			return MISSING[row.field](track) === row.empty;
	}
}

/**
 * Joins the rows that ask something by `match`: a song needs every one, or one. With none that
 * asks, every song passes.
 */
export function matchJoined<Row>(
	match: Match,
	rows: readonly Row[],
	asksOf: (row: Row) => boolean,
	passes: (row: Row) => boolean,
): boolean {
	const asking = rows.filter(asksOf);
	if (asking.length === 0) {
		return true;
	}
	return match === "all" ? asking.every(passes) : asking.some(passes);
}

/** Whether `track` is picked by `rules`. `now` is Unix seconds. */
export function matchRules(rules: SmartRules, track: Track, now: number): boolean {
	return matchJoined(rules.match, rules.rows, asks, (row) => matchRow(row, track, now));
}

export function filterByRules(
	tracks: readonly Track[],
	rules: SmartRules,
	now: number = Math.floor(Date.now() / 1000),
): Track[] {
	return tracks.filter((track) => matchRules(rules, track, now));
}

// ---- the fields and tests the builder offers ------------------------------------

/** What the builder's first menu picks. */
export type FieldId =
	| "tag"
	| "artist"
	| "album"
	| "genre"
	| "key"
	| "bpm"
	| "year"
	| "added"
	| "analysis";

/** What the builder's second menu picks, within a field. */
export type TestId = TagMatch | "is" | "isNot" | "empty" | "set" | "between" | AddedRule["kind"];

export interface TestEntry {
	id: TestId;
	label: string;
	/** The row for this test, keeping what fits of `from` (the row it replaces, if any). */
	row: (from: RuleRow | null, now: Date) => RuleRow;
}

export interface FieldEntry {
	id: FieldId;
	label: string;
	tests: readonly TestEntry[];
	/** Read from data only this device has, so another device may pick other songs. */
	deviceOnly: boolean;
}

/** Unix seconds of the start of today, in local time. */
function today(now: Date): number {
	return Math.floor(new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime() / 1000);
}

/** The date rule as `kind`, keeping its date between "after" and "before". */
export function withAddedKind(
	rule: AddedRule | null,
	kind: AddedRule["kind"],
	now: Date = new Date(),
): AddedRule {
	if (kind === "within") {
		return rule?.kind === "within" ? rule : { kind, amount: 30, unit: "days" };
	}
	const date = rule && rule.kind !== "within" ? rule.date : today(now) - 30 * DAY;
	return { kind, date };
}

const tagTest = (match: TagMatch, label: string): TestEntry => ({
	id: match,
	label,
	row: (from) =>
		from?.kind === "tags" ? { ...from, match } : { kind: "tags", match, tags: [], tagOnly: [] },
});

const namesTest = (field: NamesField, not: boolean): TestEntry => ({
	id: not ? "isNot" : "is",
	label: not ? "is not" : "is",
	row: (from) =>
		from?.kind === "names" && from.field === field
			? { ...from, not }
			: { kind: "names", field, names: [], not },
});

const emptyTest = (field: EmptyField, empty: boolean, label: string): TestEntry => ({
	id: empty ? "empty" : "set",
	label,
	row: () => ({ kind: "empty", field, empty }),
});

const isEmpty = (field: EmptyField) => [
	emptyTest(field, true, "is empty"),
	emptyTest(field, false, "is set"),
];

const rangeTest = (field: RangeField): TestEntry => ({
	id: "between",
	label: "between",
	row: (from) =>
		from?.kind === "range" && from.field === field
			? from
			: { kind: "range", field, min: null, max: null },
});

const addedTest = (kind: AddedRule["kind"], label: string): TestEntry => ({
	id: kind,
	label,
	row: (from, now) => ({
		kind: "added",
		when: withAddedKind(from?.kind === "added" ? from.when : null, kind, now),
	}),
});

const fieldEntry = (
	id: FieldId,
	label: string,
	tests: readonly TestEntry[],
	deviceOnly = false,
): FieldEntry => ({ id, label, tests, deviceOnly });

/** Every field a row can test, in the menu's order, with the tests each offers. */
export const FIELDS: Readonly<Record<FieldId, FieldEntry>> = {
	tag: fieldEntry("tag", "Tag", [
		tagTest("any", "has any of"),
		tagTest("all", "has all of"),
		tagTest("none", "has none of"),
		...isEmpty("tags"),
	]),
	artist: fieldEntry("artist", "Artist", [namesTest("artist", false), namesTest("artist", true)]),
	album: fieldEntry("album", "Album", [namesTest("album", false), namesTest("album", true)]),
	genre: fieldEntry("genre", "Genre", [
		namesTest("genre", false),
		namesTest("genre", true),
		...isEmpty("genre"),
	]),
	key: fieldEntry("key", "Key", [
		namesTest("key", false),
		namesTest("key", true),
		...isEmpty("key"),
	]),
	bpm: fieldEntry("bpm", "BPM", [rangeTest("bpm"), ...isEmpty("bpm")]),
	year: fieldEntry("year", "Year", [rangeTest("year"), ...isEmpty("year")]),
	added: fieldEntry(
		"added",
		"Added",
		[
			addedTest("within", "in the last"),
			addedTest("after", "on or after"),
			addedTest("before", "before"),
		],
		true,
	),
	analysis: fieldEntry("analysis", "Analysis", [
		emptyTest("analysis", true, "not done"),
		emptyTest("analysis", false, "done"),
	]),
};

const EMPTY_FIELD: Record<EmptyField, FieldId> = {
	tags: "tag",
	genre: "genre",
	key: "key",
	bpm: "bpm",
	year: "year",
	analysis: "analysis",
};

/** The field and test a row stands for in the builder. */
export function placeOf(row: RuleRow): { field: FieldId; test: TestId } {
	switch (row.kind) {
		case "tags":
			return { field: "tag", test: row.match };
		case "names":
			return { field: row.field, test: row.not ? "isNot" : "is" };
		case "range":
			return { field: row.field, test: "between" };
		case "added":
			return { field: "added", test: row.when.kind };
		case "empty":
			return { field: EMPTY_FIELD[row.field], test: row.empty ? "empty" : "set" };
	}
}

/** The row as another test of its field. */
export function withTest(row: RuleRow, test: TestId, now: Date = new Date()): RuleRow {
	const entry = FIELDS[placeOf(row).field].tests.find((t) => t.id === test);
	return entry ? entry.row(row, now) : row;
}

/**
 * The row as a test of another field, started from nothing: the same test when that field has
 * it, else the field's first.
 */
export function withField(row: RuleRow, id: FieldId, now: Date = new Date()): RuleRow {
	const { field: was, test } = placeOf(row);
	if (was === id) {
		return row;
	}
	const tests = FIELDS[id].tests;
	const entry = tests.find((t) => t.id === test) ?? tests[0];
	return entry ? entry.row(null, now) : row;
}

/** A row added with "+ Rule": tags, any of, none picked yet. */
export const NEW_ROW: RuleRow = { kind: "tags", match: "any", tags: [], tagOnly: [] };
