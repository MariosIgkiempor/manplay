import type { AddedRule, RuleRow, SmartRules } from "#/lib/api.ts";
import {
	asks,
	type EmptyField,
	FIELDS,
	type FieldId,
	type NamesField,
	placeOf,
	type TagMatch,
	type TagsRow,
} from "#/lib/filter-rules.ts";
import { type TagReach, tagLeaf } from "#/lib/tag-tree.ts";

export const EMPTY_RULES: SmartRules = { match: "all", rows: [] };

/** Whether any row asks something of a song. */
export function hasRules(r: SmartRules): boolean {
	return r.rows.some(asks);
}

/** The value with its objects' keys in order and a tag row's `tagOnly` as a set. */
function canonical(value: unknown): unknown {
	if (Array.isArray(value)) {
		return value.map(canonical);
	}
	if (value === null || typeof value !== "object") {
		return value;
	}
	const entries = Object.entries(value).map(([k, v]): [string, unknown] =>
		k === "tagOnly" && Array.isArray(v) ? [k, [...v].sort()] : [k, canonical(v)],
	);
	return Object.fromEntries(entries.sort(([a], [b]) => (a < b ? -1 : 1)));
}

export function sameRules(a: SmartRules, b: SmartRules): boolean {
	return JSON.stringify(canonical(a)) === JSON.stringify(canonical(b));
}

/**
 * A tag entry the backend could not name: the tag is local to another device or was deleted. It
 * comes as `?<uid>` and goes back unchanged when the rules are saved, so the uid is not lost.
 */
export function isUnknownTag(name: string): boolean {
	return name.startsWith("?");
}

/** The last level of a rule's tag, or a stand-in for one this device does not have. */
export function ruleTagLabel(name: string): string {
	return isUnknownTag(name) ? "Unknown tag" : tagLeaf(name);
}

/** How far a row's tag entry reaches: the tag alone, or the tags below it too. */
export function tagReachIn(row: TagsRow, tag: string): TagReach {
	return row.tagOnly.includes(tag) ? "tagOnly" : "withSubtags";
}

/** The row with its tag entry `tag` reaching only itself, or the tags below it too. */
export function setTagReach(row: TagsRow, tag: string, reach: TagReach): TagsRow {
	const rest = row.tagOnly.filter((x) => x !== tag);
	return { ...row, tagOnly: reach === "tagOnly" ? [...rest, tag] : rest };
}

/** A rule tag's label, saying when it leaves out the tags below it. */
function tagWords(tag: string, reach: TagReach): string {
	const label = ruleTagLabel(tag);
	return reach === "tagOnly" ? `${label} (no subtags)` : label;
}

/**
 * A name from the rules' tag rows, in their order: each tag of an "all of" row, then one "a or
 * b" for an "any of" row, joined with "+". Rows of tags a song must not have name nothing.
 */
export function autoName(r: SmartRules): string {
	const parts = r.rows.flatMap((row) => {
		if (row.kind !== "tags" || row.match === "none" || row.tags.length === 0) {
			return [];
		}
		const words = row.tags.map((t) => tagWords(t, tagReachIn(row, t)));
		return row.match === "all" ? words : [words.join(" or ")];
	});
	return parts.length > 0 ? parts.join(" + ") : "New smart playlist";
}

/** Takes `tag` out of every tag row. */
export function removeTag(r: SmartRules, tag: string): SmartRules {
	const drop = (names: readonly string[]) => names.filter((x) => x !== tag);
	return {
		...r,
		rows: r.rows.map((row) =>
			row.kind === "tags" ? { ...row, tags: drop(row.tags), tagOnly: drop(row.tagOnly) } : row,
		),
	};
}

/** `YYYY-MM-DD` for a date input, in local time. */
export function dateInput(unix: number): string {
	const d = new Date(unix * 1000);
	const pad = (n: number) => String(n).padStart(2, "0");
	return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** Local midnight of a date input's value; null while it is incomplete. */
export function fromDateInput(value: string): number | null {
	const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
	if (!m) {
		return null;
	}
	return Math.floor(new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).getTime() / 1000);
}

/** "a", "a and b", "a, b and c" (or "or"). */
export function listWords(words: readonly string[], conj: "and" | "or"): string {
	if (words.length <= 1) {
		return words[0] ?? "";
	}
	return `${words.slice(0, -1).join(", ")} ${conj} ${words[words.length - 1]}`;
}

/** How dates and keys read in the sentence: the user's own notation for keys. */
export interface Wording {
	date: (unix: number) => string;
	key: (key: string) => string;
}

const shortDate = (unix: number) =>
	new Date(unix * 1000).toLocaleDateString(undefined, {
		day: "numeric",
		month: "short",
		year: "numeric",
	});

export const PLAIN_WORDING: Wording = { date: shortDate, key: (key) => key };

function rangeWords(
	min: number | null,
	max: number | null,
	words: { at: string; unit: string; up: string; down: string },
): string {
	const { at, unit, up, down } = words;
	if (min !== null && max !== null) {
		return min === max ? `${at} ${min}${unit}` : `${at} ${min}–${max}${unit}`;
	}
	return min !== null ? `${at} ${min}${unit} ${up}` : `${at} ${max}${unit} ${down}`;
}

const RANGE_WORDS = {
	bpm: { at: "at", unit: " BPM", up: "or faster", down: "or slower" },
	year: { at: "from", unit: "", up: "or later", down: "or earlier" },
} as const;

function addedWords(rule: AddedRule, wording: Wording): string {
	if (rule.kind === "within") {
		const unit = rule.amount === 1 ? rule.unit.slice(0, -1) : rule.unit;
		return rule.amount === 1
			? `added in the last ${unit}`
			: `added in the last ${rule.amount} ${unit}`;
	}
	return rule.kind === "after"
		? `added on or after ${wording.date(rule.date)}`
		: `added before ${wording.date(rule.date)}`;
}

/** What a names row says before its names: has them, or has none of them. */
const NAMES_WORDS: Record<NamesField, { has: string; not: string }> = {
	artist: { has: "by", not: "not by" },
	album: { has: "from the album", not: "not from the album" },
	genre: { has: "in the genre", not: "not in the genre" },
	key: { has: "in the key", not: "not in the key" },
};

/** What an empty row says: the field missing, or set. */
const EMPTY_WORDS: Record<EmptyField, { empty: string; set: string }> = {
	tags: { empty: "with no tags", set: "with tags" },
	genre: { empty: "with no genre", set: "with a genre" },
	key: { empty: "with no key", set: "with a key" },
	bpm: { empty: "with no BPM", set: "with a BPM" },
	year: { empty: "with no year", set: "with a year" },
	analysis: { empty: "not analyzed", set: "analyzed" },
};

/** A piece of the rule sentence: plain words, a tag in its row's colours, or a row's words. */
export type Part =
	| { text: string }
	| { tag: string; match: TagMatch; reach: TagReach }
	| { field: FieldId; text: string; deviceOnly: boolean };

function tagParts(row: TagsRow): Part[] {
	const conj = row.match === "all" ? " and " : " or ";
	return row.tags.flatMap((tag, i) => {
		const sep = i === 0 ? [] : [{ text: i === row.tags.length - 1 ? conj : ", " }];
		return [...sep, { tag, match: row.match, reach: tagReachIn(row, tag) }];
	});
}

function rowText(row: Exclude<RuleRow, TagsRow>, wording: Wording): string {
	switch (row.kind) {
		case "names": {
			const names = row.field === "key" ? row.names.map(wording.key) : row.names;
			const lead = NAMES_WORDS[row.field];
			return `${row.not ? lead.not : lead.has} ${listWords(names, "or")}`;
		}
		case "range":
			return rangeWords(row.min, row.max, RANGE_WORDS[row.field]);
		case "added":
			return addedWords(row.when, wording);
		case "empty":
			return EMPTY_WORDS[row.field][row.empty ? "empty" : "set"];
	}
}

/** One row in words, as the sentence and a search chip read it; nothing for a row that asks nothing. */
export function rowParts(row: RuleRow, wording: Wording = PLAIN_WORDING): Part[] {
	if (!asks(row)) {
		return [];
	}
	if (row.kind === "tags") {
		return [{ text: row.match === "none" ? "not tagged " : "tagged " }, ...tagParts(row)];
	}
	const field = placeOf(row).field;
	return [{ field, text: rowText(row, wording), deviceOnly: FIELDS[field].deviceOnly }];
}

/** Segments of a sentence joined as `match` joins its rows, after "Songs". */
export function sentenceParts(match: SmartRules["match"], segments: readonly Part[][]): Part[] {
	const asking = segments.filter((seg) => seg.length > 0);
	if (asking.length === 0) {
		return [{ text: "Every song in the library" }];
	}
	const joiner = match === "all" ? ", " : ", or ";
	return [
		{ text: "Songs " },
		...asking.flatMap((seg, i) => (i === 0 ? seg : [{ text: joiner }, ...seg])),
	];
}

/** The rules read back as one sentence, in pieces so tags can be drawn as chips. */
export function describeParts(r: SmartRules, wording: Wording = PLAIN_WORDING): Part[] {
	return sentenceParts(
		r.match,
		r.rows.map((row) => rowParts(row, wording)),
	);
}

/** The words of parts, tags by their last level. */
export function partsText(parts: readonly Part[]): string {
	return parts.map((p) => ("tag" in p ? tagWords(p.tag, p.reach) : p.text)).join("");
}

/** The rules as one plain sentence, for the list of smart playlists. */
export function describeRules(r: SmartRules, wording: Wording = PLAIN_WORDING): string {
	return partsText(describeParts(r, wording));
}
