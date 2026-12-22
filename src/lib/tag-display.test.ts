import { describe, expect, it } from "vitest";
import {
	DEFAULT_TAG_DISPLAYS,
	displayIn,
	parseTagDisplays,
	TAG_SECTION_IDS,
	tagHierarchy,
	tagSectionsOn,
} from "#/lib/tag-display.ts";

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

describe("a phone", () => {
	it.each([
		["phone", "icon", "leaf"],
		["phone", "path", "path"],
		["phone", "leaf", "leaf"],
		["wide", "icon", "icon"],
	] as const)("on a %s layout %s shows as %s", (layout, chosen, shown) => {
		expect(displayIn(layout, chosen)).toBe(shown);
	});

	it("has no tag keys to choose a look for", () => {
		expect(tagSectionsOn("folder")).toEqual(TAG_SECTION_IDS);
		expect(tagSectionsOn("streamed")).toEqual(TAG_SECTION_IDS.filter((s) => s !== "tagKeys"));
	});
});
