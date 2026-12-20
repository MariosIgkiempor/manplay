import { describe, expect, it } from "vitest";
import { keyboardInset } from "#/lib/use-keyboard-inset.ts";

describe("keyboardInset", () => {
	it.each([
		{ name: "no keyboard", height: 844, shown: 844, zoom: 1, inset: 0 },
		{ name: "a keyboard", height: 844, shown: 508, zoom: 1, inset: 336 },
		{ name: "the bar over a hardware keyboard", height: 844, shown: 789, zoom: 1, inset: 55 },
		{ name: "a rounding", height: 844, shown: 843.4, zoom: 1, inset: 0 },
		{ name: "a page pinched larger", height: 844, shown: 422, zoom: 2, inset: 0 },
		{ name: "more shown than there is", height: 844, shown: 860, zoom: 1, inset: 0 },
	])("$name", ({ height, shown, zoom, inset }) => {
		expect(keyboardInset(height, shown, zoom)).toBe(inset);
	});
});
