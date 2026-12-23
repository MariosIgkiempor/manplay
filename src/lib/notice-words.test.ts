import { createElement } from "react";
import { describe, expect, it } from "vitest";
import { wordsAndNumber } from "#/lib/notice-words.ts";

describe("wordsAndNumber", () => {
	it.each([
		{ children: "5 duplicates", words: "5 duplicates", number: "5" },
		{
			children: ["Different cues on ", "2 songs"],
			words: "Different cues on 2 songs",
			number: "2",
		},
		{ children: ["1,204", " missing"], words: "1,204 missing", number: "1,204" },
		{ children: ["1 204", " missing"], words: "1 204 missing", number: "1 204" },
	])("$words is $number for short", ({ children, words, number }) => {
		expect(wordsAndNumber(children)).toEqual({ words, number });
	});

	it.each([
		{ name: "words with no number", children: "Restart to finish restoring" },
		{ name: "anything but text", children: [createElement("b", { key: "b" }, 3), " issues"] },
	])("$name stay as they are", ({ children }) => {
		expect(wordsAndNumber(children)).toBeNull();
	});
});
