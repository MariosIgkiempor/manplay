import { describe, expect, it } from "vitest";
import { exportNameSchema, tagIconSchema } from "#/lib/item-labels.ts";

describe("exportNameSchema", () => {
	it.each([
		["Peak time", "Peak time"],
		["  Warm up ", "Warm up"],
		["", null],
		["   ", null],
		["Two\nlines", null],
		["Tab\there", null],
		["x".repeat(200), "x".repeat(200)],
		["x".repeat(201), null],
	])("%j → %j", (text, want) => {
		const parsed = exportNameSchema.safeParse(text);
		expect(parsed.success ? parsed.data : null).toBe(want);
	});
});

describe("tagIconSchema", () => {
	it.each<[unknown, boolean]>([
		[{ kind: "symbol", symbol: "flame" }, true],
		[{ kind: "symbol", symbol: "music-2" }, true],
		[{ kind: "emoji", emoji: "🔥" }, true],
		[{ kind: "symbol", symbol: "Flame" }, false],
		[{ kind: "symbol", symbol: "" }, false],
		[{ kind: "emoji", emoji: "" }, false],
		[{ kind: "picture", url: "x" }, false],
		["🔥", false],
	])("%j valid: %s", (value, ok) => {
		expect(tagIconSchema.safeParse(value).success).toBe(ok);
	});
});
