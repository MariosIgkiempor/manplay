import { describe, expect, it } from "vitest";
import type { RuleRow, SmartRules } from "#/lib/api.ts";
import type { TagMatch, TagsRow } from "#/lib/filter-rules.ts";
import {
	autoName,
	dateInput,
	describeRules,
	EMPTY_RULES,
	fromDateInput,
	hasRules,
	isUnknownTag,
	removeTag,
	ruleTagLabel,
	sameRules,
	setTagReach,
	tagReachIn,
} from "#/lib/smart-rules.ts";

const tags = (match: TagMatch, ...names: string[]): TagsRow => ({
	kind: "tags",
	match,
	tags: names,
	tagOnly: [],
});
const rules = (...rows: RuleRow[]): SmartRules => ({ match: "all", rows });

describe("autoName", () => {
	it("names the playlist after its tag rows, in their order", () => {
		expect(autoName(rules(tags("all", "instrumental", "Genre/House")))).toBe(
			"instrumental + House",
		);
		expect(autoName(rules(tags("all", "a"), tags("any", "b", "c")))).toBe("a + b or c");
		expect(autoName(rules(tags("any", "b", "c"), tags("all", "a")))).toBe("b or c + a");
		expect(autoName(rules(tags("none", "vocal"), tags("any", "x")))).toBe("x");
		expect(autoName(EMPTY_RULES)).toBe("New smart playlist");
	});
});

describe("date inputs", () => {
	it("round-trips a date input", () => {
		const unix = fromDateInput("2026-09-01");
		expect(unix).not.toBeNull();
		expect(dateInput(unix ?? 0)).toBe("2026-09-01");
		expect(fromDateInput("2026-09")).toBeNull();
	});
});

describe("hasRules and sameRules", () => {
	it("tells rules that ask nothing and equal rules apart", () => {
		expect(hasRules(EMPTY_RULES)).toBe(false);
		expect(hasRules(rules(tags("any")))).toBe(false);
		expect(hasRules(rules({ kind: "range", field: "bpm", min: 120, max: null }))).toBe(true);
		expect(
			sameRules(
				rules({ kind: "added", when: { kind: "within", amount: 2, unit: "weeks" } }),
				rules({ when: { unit: "weeks", amount: 2, kind: "within" }, kind: "added" }),
			),
		).toBe(true);
		expect(sameRules(EMPTY_RULES, rules(tags("all", "x")))).toBe(false);
		expect(sameRules(rules(tags("all", "x")), { ...rules(tags("all", "x")), match: "any" })).toBe(
			false,
		);
	});

	it("counts the order of rows", () => {
		const a = tags("any", "a");
		const b = tags("any", "b");
		expect(sameRules(rules(a, b), rules(b, a))).toBe(false);
	});
});

describe("describeRules", () => {
	it("reads the rules back as a sentence", () => {
		expect(describeRules(EMPTY_RULES)).toBe("Every song in the library");
		expect(
			describeRules(
				rules(
					tags("all", "instrumental", "Genre/House"),
					tags("none", "vocal"),
					{ kind: "added", when: { kind: "within", amount: 30, unit: "days" } },
					{ kind: "range", field: "bpm", min: 120, max: 128 },
				),
			),
		).toBe(
			"Songs tagged instrumental and House, not tagged vocal, added in the last 30 days, at 120–128 BPM",
		);
		expect(
			describeRules(
				rules(
					tags("any", "a", "b", "c"),
					{ kind: "added", when: { kind: "within", amount: 1, unit: "weeks" } },
					{ kind: "range", field: "bpm", min: null, max: 100 },
				),
			),
		).toBe("Songs tagged a, b or c, added in the last week, at 100 BPM or slower");
	});

	it("reads each kind of row", () => {
		const say = (row: RuleRow) => describeRules(rules(row));
		expect(say({ kind: "names", field: "artist", names: ["Bicep", "Four Tet"], not: false })).toBe(
			"Songs by Bicep or Four Tet",
		);
		expect(say({ kind: "names", field: "genre", names: ["House"], not: true })).toBe(
			"Songs not in the genre House",
		);
		expect(say({ kind: "range", field: "year", min: 2019, max: null })).toBe(
			"Songs from 2019 or later",
		);
		expect(say({ kind: "empty", field: "genre", empty: true })).toBe("Songs with no genre");
		expect(say({ kind: "empty", field: "analysis", empty: true })).toBe("Songs not analyzed");
		expect(say({ kind: "added", when: { kind: "after", date: 0 } })).toMatch(
			/^Songs added on or after /,
		);
	});

	it("leaves out rows that ask nothing and joins any with or", () => {
		const r: SmartRules = {
			match: "any",
			rows: [
				tags("any", "House"),
				tags("all"),
				{ kind: "names", field: "artist", names: ["Bicep"], not: false },
			],
		};
		expect(describeRules(r)).toBe("Songs tagged House, or by Bicep");
	});

	it("shows keys in the notation it is given", () => {
		const key: RuleRow = { kind: "names", field: "key", names: ["Am"], not: false };
		expect(describeRules(rules(key), { date: String, key: () => "8A" })).toBe(
			"Songs in the key 8A",
		);
	});
});

describe("tags this device does not have", () => {
	it("shows a stand-in for an unknown tag", () => {
		expect(isUnknownTag("?0190a0e5-7c1e-7d3a-8b1b-2f6a1c3d4e5f")).toBe(true);
		expect(isUnknownTag("Genre/House")).toBe(false);
		expect(ruleTagLabel("?0190a0e5")).toBe("Unknown tag");
		expect(ruleTagLabel("Genre/House")).toBe("House");
		expect(describeRules(rules(tags("all", "?x", "Genre/House")))).toBe(
			"Songs tagged Unknown tag and House",
		);
	});
});

describe("removeTag", () => {
	it("takes the tag out of every tag row and keeps the rows", () => {
		const r = rules({ ...tags("any", "a", "b"), tagOnly: ["a"] }, tags("none", "a"), {
			kind: "empty",
			field: "genre",
			empty: true,
		});
		expect(removeTag(r, "a").rows).toEqual([
			tags("any", "b"),
			tags("none"),
			{ kind: "empty", field: "genre", empty: true },
		]);
	});
});

describe("a tag without its subtags", () => {
	const house = tags("all", "Genre/House");
	const alone = setTagReach(house, "Genre/House", "tagOnly");

	it.each([
		["a tag nobody changed", house, "withSubtags"],
		["a tag set alone", alone, "tagOnly"],
		["a tag set back", setTagReach(alone, "Genre/House", "withSubtags"), "withSubtags"],
	])("%s", (_, row, reach) => {
		expect(tagReachIn(row, "Genre/House")).toBe(reach);
	});

	it("is told apart by sameRules and named in the sentence", () => {
		expect(sameRules(rules(house), rules(alone))).toBe(false);
		expect(describeRules(rules(alone))).toBe("Songs tagged House (no subtags)");
		expect(autoName(rules(alone))).toBe("House (no subtags)");
	});
});
