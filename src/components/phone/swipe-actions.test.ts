import { describe, expect, it } from "vitest";
import type { MenuEntry } from "#/components/menu.tsx";
import { swipesOf } from "#/components/phone/swipe-actions.tsx";

const action = (label: string, more: { disabled?: boolean; destructive?: boolean } = {}) => ({
	label,
	icon: null,
	onSelect: () => undefined,
	...more,
});
const remove = action("Delete…", { destructive: true });

describe("swipesOf", () => {
	it.each<{ name: string; entries: MenuEntry[]; words: (string | undefined)[] }>([
		{
			name: "the first row and the one that removes",
			entries: [action("Play"), "separator", action("Rename"), remove],
			words: ["Play", "Delete"],
		},
		{
			name: "only the removing one when the first cannot be used",
			entries: [action("Play", { disabled: true }), action("Rename"), remove],
			words: ["Delete"],
		},
		{
			name: "nothing left out of a menu that removes nothing",
			entries: [null, false, action("Play")],
			words: ["Play"],
		},
		{ name: "nothing for an empty menu", entries: [], words: [] },
	])("gives $name", ({ entries, words }) => {
		expect(swipesOf(entries).map((a) => a.short ?? a.label)).toEqual(words);
	});
});
