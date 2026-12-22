import { describe, expect, it } from "vitest";
import { followSaved, type SavedDraft } from "#/lib/use-saved-draft.ts";

describe("followSaved", () => {
	it.each<{ name: string; state: SavedDraft<string>; saved: string; draft: string }>([
		{
			name: "an unedited draft takes in what was saved elsewhere",
			state: { saved: "House", draft: "House" },
			saved: "Groove",
			draft: "Groove",
		},
		{
			name: "an edited draft keeps its edits",
			state: { saved: "House", draft: "House, Peak" },
			saved: "Groove",
			draft: "House, Peak",
		},
		{
			name: "a draft just saved stays as it is",
			state: { saved: "House", draft: "House, Peak" },
			saved: "House, Peak",
			draft: "House, Peak",
		},
		{
			name: "nothing new was saved",
			state: { saved: "House", draft: "House, Peak" },
			saved: "House",
			draft: "House, Peak",
		},
	])("$name", ({ state, saved, draft }) => {
		expect(followSaved(state, saved, Object.is)).toEqual({ saved, draft });
	});
});
