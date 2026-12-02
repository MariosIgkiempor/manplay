import { describe, expect, it } from "vitest";
import { parseReviewView, type ReviewView } from "#/lib/sync-review-view.ts";

describe("parseReviewView", () => {
	it.each<{ raw: unknown; expected: ReviewView }>([
		{ raw: "changes", expected: "changes" },
		{ raw: "albums", expected: "changes" },
		{ raw: "folders", expected: "folders" },
		{ raw: null, expected: "changes" },
		{ raw: "Folders", expected: "changes" },
		{ raw: "tree", expected: "changes" },
		{ raw: 1, expected: "changes" },
	])("$raw", ({ raw, expected }) => {
		expect(parseReviewView(raw)).toBe(expected);
	});
});
