import { describe, expect, it } from "vitest";
import { exportNameSchema, SYMBOL_EMOJI, tagIconSchema } from "#/lib/item-labels.ts";
import SYMBOL_CASES from "#/lib/symbol-emoji-cases.json" with { type: "json" };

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
	it.each<[unknown, string | null]>([
		[{ kind: "emoji", emoji: "🔥" }, "🔥"],
		[{ kind: "emoji", emoji: " 🎧 " }, "🎧"],
		[{ kind: "emoji", emoji: "" }, null],
		[{ kind: "picture", url: "x" }, null],
		["🔥", null],
	])("%j → %j", (value, want) => {
		const parsed = tagIconSchema.safeParse(value);
		expect(parsed.success ? parsed.data : null).toEqual(
			want === null ? null : { kind: "emoji", emoji: want },
		);
	});

	// The same cases as `labels.rs`, so both sides read a symbol alike.
	it.each(SYMBOL_CASES)("the symbol $symbol reads as $emoji", ({ symbol, emoji }) => {
		const parsed = tagIconSchema.safeParse({ kind: "symbol", symbol });
		expect(parsed.success ? parsed.data : null).toEqual(
			emoji === null ? null : { kind: "emoji", emoji },
		);
	});

	it("has a case for every symbol the app drew", () => {
		expect([...SYMBOL_EMOJI.keys()].every((s) => SYMBOL_CASES.some((c) => c.symbol === s))).toBe(
			true,
		);
	});
});
