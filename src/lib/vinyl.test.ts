import { describe, expect, it } from "vitest";
import { keyHue } from "#/lib/vinyl.ts";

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
