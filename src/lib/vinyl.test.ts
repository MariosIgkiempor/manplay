import { describe, expect, it } from "vitest";
import { keyHue, sideNumber } from "#/lib/vinyl.ts";

describe("sideNumber", () => {
	it("numbers four to a side", () => {
		expect([0, 1, 2, 3, 4, 7, 8].map(sideNumber)).toEqual([
			"A1",
			"A2",
			"A3",
			"A4",
			"B1",
			"B4",
			"C1",
		]);
	});
});

describe("keyHue", () => {
	it("gives each wheel number its own hue, the B keys a little further round", () => {
		expect(keyHue("8A")).toBe(210);
		expect(keyHue("8B")).toBe(222);
		expect(keyHue("1A")).toBe(0);
		expect(keyHue("12B")).toBe(342);
	});

	it("reads keys in rekordbox spelling", () => {
		expect(keyHue("Am")).toBe(keyHue("8A"));
		expect(keyHue("C")).toBe(keyHue("8B"));
	});

	it("has no hue for a key off the wheel", () => {
		expect(keyHue("")).toBeNull();
		expect(keyHue("13A")).toBeNull();
	});
});
