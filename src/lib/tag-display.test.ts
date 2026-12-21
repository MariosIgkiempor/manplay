import { describe, expect, it } from "vitest";
import { DEFAULT_TAG_DISPLAYS, parseTagDisplays, tagHierarchy } from "#/lib/tag-display.ts";

describe("kept tag displays", () => {
	it.each([
		["nothing kept", null, DEFAULT_TAG_DISPLAYS],
		["not JSON", "{", DEFAULT_TAG_DISPLAYS],
		["not an object", "[1]", DEFAULT_TAG_DISPLAYS],
		["one section chosen", '{"songs":"path"}', { ...DEFAULT_TAG_DISPLAYS, songs: "path" }],
		["a way this build lacks", '{"songs":"huge"}', DEFAULT_TAG_DISPLAYS],
		["a section this build lacks", '{"later":"leaf"}', DEFAULT_TAG_DISPLAYS],
	])("%s", (_, raw, want) => {
		expect(parseTagDisplays(raw)).toEqual(want);
	});
});

describe("tag hierarchy", () => {
	it.each([
		["Genre/House/Deep", "Genre › House › Deep"],
		["Vocal", "Vocal"],
	])("%s", (path, want) => {
		expect(tagHierarchy(path)).toBe(want);
	});
});
