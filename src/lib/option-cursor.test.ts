import { describe, expect, it } from "vitest";
import { pickerKey, stepOption } from "#/lib/option-cursor.ts";

describe("stepOption", () => {
	const options = [false, true, false, true].map((pickable, i) => ({ key: String(i), pickable }));
	it.each<[string, number, -1 | 1, number]>([
		["down, over a row that only holds others", 1, 1, 3],
		["up, over one too", 3, -1, 1],
		["down from the last, round to the first", 3, 1, 1],
		["up from the first, round to the last", 1, -1, 3],
	])("steps %s", (_, at, by, expected) => {
		expect(stepOption(options, at, by)).toBe(expected);
	});

	it("stays where nothing can be picked", () => {
		expect(stepOption([], -1, 1)).toBe(-1);
		expect(stepOption([{ key: "a", pickable: false }], -1, 1)).toBe(-1);
	});
});

describe("pickerKey", () => {
	const press = (key: string, code: string, ctrlKey = false) => ({ key, code, ctrlKey });
	it.each([
		{ name: "↓", event: press("ArrowDown", "ArrowDown"), expected: { kind: "step", by: 1 } },
		{ name: "↑", event: press("ArrowUp", "ArrowUp"), expected: { kind: "step", by: -1 } },
		{ name: "Ctrl+J", event: press("j", "KeyJ", true), expected: { kind: "step", by: 1 } },
		{ name: "Ctrl+K", event: press("k", "KeyK", true), expected: { kind: "step", by: -1 } },
		{ name: "Ctrl+N", event: press("n", "KeyN", true), expected: { kind: "step", by: 1 } },
		{ name: "Ctrl+P", event: press("p", "KeyP", true), expected: { kind: "step", by: -1 } },
		{ name: "Enter", event: press("Enter", "Enter"), expected: { kind: "pick" } },
		{ name: "Escape", event: press("Escape", "Escape"), expected: { kind: "escape" } },
		{ name: "j typed", event: press("j", "KeyJ"), expected: null },
		{ name: "k typed", event: press("k", "KeyK"), expected: null },
	])("reads $name", ({ event, expected }) => {
		expect(pickerKey(event)).toEqual(expected);
	});
});
