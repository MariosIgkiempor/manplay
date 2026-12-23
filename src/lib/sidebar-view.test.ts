import { describe, expect, it } from "vitest";
import { floats, nextSidebarView, type SidebarMove, type SidebarView } from "#/lib/sidebar-view.ts";

describe("nextSidebarView", () => {
	it.each<[SidebarView, SidebarMove, SidebarView]>([
		["open", "fold", "folded"],
		["open", "unfold", "open"],
		["open", "peek", "open"],
		["open", "leave", "open"],
		["open", "gone", "open"],
		["folded", "fold", "folded"],
		["folded", "unfold", "open"],
		["folded", "peek", "peeking"],
		["folded", "leave", "folded"],
		["folded", "gone", "folded"],
		["peeking", "fold", "leaving"],
		["peeking", "unfold", "open"],
		["peeking", "peek", "peeking"],
		["peeking", "leave", "leaving"],
		["peeking", "gone", "peeking"],
		["leaving", "fold", "leaving"],
		["leaving", "unfold", "open"],
		["leaving", "peek", "leaving"],
		["leaving", "leave", "leaving"],
		["leaving", "gone", "folded"],
	])("%s, then %s: %s", (view, move, next) => {
		expect(nextSidebarView(view, move)).toBe(next);
	});
});

describe("floats", () => {
	it.each<[SidebarView, boolean]>([
		["open", false],
		["folded", false],
		["peeking", true],
		["leaving", true],
	])("%s: %s", (view, over) => {
		expect(floats(view)).toBe(over);
	});
});
