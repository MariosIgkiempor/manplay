import { describe, expect, it } from "vitest";
import type { Tag } from "#/lib/api.ts";
import { canDraw, iconsByTag, parseEmoji, TAG_SYMBOLS } from "#/lib/tag-icons.ts";

describe("parseEmoji", () => {
	it.each([
		["🔥", "🔥"],
		[" 🎧 ", "🎧"],
		["👩🏽‍💻", "👩🏽‍💻"],
		["🇬🇧", "🇬🇧"],
		["❤️", "❤️"],
		["1️⃣", "1️⃣"],
		["", null],
		["a", null],
		["1", null],
		["🔥🔥", null],
		["🔥 a", null],
		["🔥a", null],
		["#", null],
	])("%j → %j", (text, want) => {
		expect(parseEmoji(text)).toBe(want);
	});
});

describe("TAG_SYMBOLS", () => {
	it("stores names as the backend accepts them", () => {
		for (const name of TAG_SYMBOLS.keys()) {
			expect(name).toMatch(/^[a-z0-9-]{1,40}$/);
		}
	});
});

describe("iconsByTag", () => {
	const tag = (name: string, icon: Tag["icon"]): Tag => ({
		id: 1,
		name,
		trackCount: 0,
		scope: "shared",
		hidden: false,
		held: false,
		exportName: null,
		icon,
		oneOf: false,
	});
	it("keeps the icons this build can draw, by lower-case path", () => {
		const icons = iconsByTag([
			tag("Genre/House", { kind: "emoji", emoji: "🏠" }),
			tag("Vocal", { kind: "symbol", symbol: "mic" }),
			tag("Newer", { kind: "symbol", symbol: "not-a-symbol-here" }),
			tag("Plain", null),
		]);
		expect([...icons.keys()]).toEqual(["genre/house", "vocal"]);
		expect(canDraw({ kind: "symbol", symbol: "not-a-symbol-here" })).toBe(false);
	});
});
