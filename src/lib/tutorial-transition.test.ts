import { describe, expect, it } from "vitest";
import { type Crossing, parseCrossing } from "#/lib/tutorial-transition.ts";

describe("parseCrossing", () => {
	it.each<[string, string | null, Crossing | null]>([
		["nothing carried", null, null],
		["not JSON", "{", null],
		["into a chapter", '{"kind":"enter","chapter":"import"}', { kind: "enter", chapter: "import" }],
		["out of the tutorial", '{"kind":"leave","chapter":null}', { kind: "leave", chapter: null }],
		["an unknown way", '{"kind":"sideways","chapter":null}', null],
		["an unknown chapter", '{"kind":"enter","chapter":"mastering"}', null],
		["no chapter given", '{"kind":"enter"}', null],
	])("%s", (_, raw, expected) => {
		expect(parseCrossing(raw)).toEqual(expected);
	});
});
