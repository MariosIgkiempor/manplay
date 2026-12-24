import { describe, expect, it } from "vitest";
import { shallowEqual } from "./shallow-equal.ts";

const save = () => undefined;

describe("shallowEqual", () => {
	it.each([
		["the same value", 1, 1, true],
		["other values", 1, 2, false],
		["nothing and an object", null, {}, false],
		["two empty objects", {}, {}, true],
		["the same entries", { noGoTo: true, save }, { save, noGoTo: true }, true],
		["another function", { save }, { save: () => undefined }, false],
		["an entry more", { save }, { save, from: "tag" }, false],
		["an entry less", { save, from: "tag" }, { save }, false],
		["another entry left out", { save: undefined }, { untag: undefined }, false],
		["nested objects made again", { edit: { save } }, { edit: { save } }, false],
	])("compares %s", (_, a, b, equal) => {
		expect(shallowEqual(a, b)).toBe(equal);
	});

	it.each([
		["the same", { edit: { save }, menu: null }, { edit: { save }, menu: null }, true],
		["a part taken away", { edit: { save } }, { edit: null }, false],
		["a part that does something else", { edit: { save } }, { edit: { save: null } }, false],
	])("compares a level down when told to: %s", (_, a, b, equal) => {
		expect(shallowEqual(a, b, shallowEqual)).toBe(equal);
	});
});
