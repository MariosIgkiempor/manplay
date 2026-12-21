import { describe, expect, it } from "vitest";
import type { Tag } from "#/lib/api.ts";
import { iconsByTag, parseEmoji } from "#/lib/tag-icons.ts";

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
	it("keeps the tags with an icon, by lower-case path", () => {
		const icons = iconsByTag([
			tag("Genre/House", { kind: "emoji", emoji: "🏠" }),
			tag("Vocal", { kind: "emoji", emoji: "🎤" }),
			tag("Plain", null),
		]);
		expect([...icons.keys()]).toEqual(["genre/house", "vocal"]);
	});
});
