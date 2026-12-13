import { describe, expect, it } from "vitest";
import { type Chord, parseChord, resolveBindings } from "#/lib/shortcuts.ts";
import {
	clearTagKey,
	keepTagKeys,
	NO_TAG_KEYS,
	parseTagKeys,
	reservedForTagKey,
	serializeTagKeys,
	setTagKey,
	shortcutsOnKey,
	tagKeyAdds,
	tagOnKey,
} from "#/lib/tag-keys.ts";

const chord = (text: string): Chord => {
	const parsed = parseChord(text);
	if (parsed === null) {
		throw new Error(text);
	}
	return parsed;
};

describe("tag keys", () => {
	it("gives a key to one tag at a time", () => {
		const one = setTagKey(NO_TAG_KEYS, 1, chord("Digit1"));
		const moved = setTagKey(one, 2, chord("Digit1"));
		expect(tagOnKey(moved, chord("Digit1"))).toBe(2);
		expect(moved.has(1)).toBe(false);
	});

	it("gives a tag one key, the last one set", () => {
		const keys = setTagKey(setTagKey(NO_TAG_KEYS, 1, chord("Digit1")), 1, chord("Digit2"));
		expect([...keys]).toEqual([[1, "Digit2"]]);
		expect(tagOnKey(keys, chord("Digit1"))).toBeNull();
	});

	it("takes a key off", () => {
		const keys = clearTagKey(setTagKey(NO_TAG_KEYS, 1, chord("Digit1")), 1);
		expect(keys.size).toBe(0);
	});

	it("reads back what it stored", () => {
		const keys = setTagKey(setTagKey(NO_TAG_KEYS, 4, chord("Digit1")), 9, chord("shift+KeyB"));
		expect(parseTagKeys(serializeTagKeys(keys))).toEqual(keys);
	});

	it.each([
		["nothing stored", null],
		["broken JSON", "{"],
		["not an object", "[1]"],
	])("reads %s as no keys", (_, json) => {
		expect(parseTagKeys(json).size).toBe(0);
	});

	it("drops only the entries it cannot read", () => {
		const keys = parseTagKeys(
			JSON.stringify({ 1: "Digit1", two: "Digit2", 3: "NotAKey", 4: "shift+KeyQ" }),
		);
		expect([...keys]).toEqual([
			[1, "Digit1"],
			[4, "shift+KeyQ"],
		]);
	});

	it("forgets the keys of tags that are gone, and keeps the same keys when none are", () => {
		const keys = setTagKey(setTagKey(NO_TAG_KEYS, 1, chord("Digit1")), 2, chord("Digit2"));
		expect([...keepTagKeys(keys, new Set([2]))]).toEqual([[2, "Digit2"]]);
		expect(keepTagKeys(keys, new Set([1, 2]))).toBe(keys);
	});
});

describe("shortcutsOnKey", () => {
	const defaults = resolveBindings({});

	it("finds app and list shortcuts on the key", () => {
		expect(shortcutsOnKey(defaults, chord("KeyA"))).toEqual(["addPlaying"]);
		expect(shortcutsOnKey(defaults, chord("KeyJ"))).toEqual(["listNext"]);
	});

	it("leaves the grid editor's and the file browser's keys free", () => {
		// Hot cue A on the deck; "Next match" in the file browser.
		expect(shortcutsOnKey(defaults, chord("Digit1"))).toEqual([]);
		expect(shortcutsOnKey(defaults, chord("KeyB"))).toEqual([]);
	});
});

it("says when the system keeps a key", () => {
	expect(reservedForTagKey(chord("mod+KeyC"))).toBe("Copy");
	expect(reservedForTagKey(chord("mod+KeyQ"))).toBe("Quit");
	expect(reservedForTagKey(chord("Digit1"))).toBeNull();
});

describe("tagKeyAdds", () => {
	it("adds while any song lacks the tag", () => {
		expect(tagKeyAdds([["House"], []], "house")).toBe(true);
		expect(tagKeyAdds([[]], "House")).toBe(true);
	});

	it("takes it off when every song has it", () => {
		expect(tagKeyAdds([["House"], ["house", "Vocal"]], "House")).toBe(false);
	});

	it("counts only the tag itself, not one below it", () => {
		expect(tagKeyAdds([["House/Deep"]], "House")).toBe(true);
	});
});
