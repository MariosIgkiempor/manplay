import { describe, expect, it } from "vitest";
import { entersText, type FocusedElement } from "#/lib/keyboard.ts";

describe("entersText", () => {
	const input = (type: string): FocusedElement => ({
		tagName: "INPUT",
		type,
		isContentEditable: false,
	});
	it.each<[string, FocusedElement, boolean]>([
		["a text field", input("text"), true],
		["a search field", input("search"), true],
		["a number field", input("number"), true],
		["an input with no type", { tagName: "INPUT", isContentEditable: false }, true],
		["a text area", { tagName: "TEXTAREA", isContentEditable: false }, true],
		["editable text", { tagName: "DIV", isContentEditable: true }, true],
		["the waveform's seek slider", input("range"), false],
		["a checkbox", input("checkbox"), false],
		["a radio button", input("radio"), false],
		["a button", { tagName: "BUTTON", isContentEditable: false }, false],
	])("%s", (_, element, expected) => {
		expect(entersText(element)).toBe(expected);
	});
});
