import { describe, expect, it } from "vitest";
import { findText, foldText } from "#/lib/compare-text.ts";

describe("foldText", () => {
	it.each([
		{ query: "solene", text: "Mira Solène" },
		{ query: "SOLÈNE", text: "Mira Solène" },
		{ query: "apres", text: "Après Minuit" },
		{ query: "après", text: "Apres Minuit" },
		{ query: "bjork", text: "Björk" },
		{ query: "cafe\u0301", text: "Café del Mar" },
	])("finds $text by $query", ({ query, text }) => {
		expect(foldText(text)).toContain(foldText(query));
	});

	it("keeps different letters apart", () => {
		expect(foldText("Solène")).not.toContain(foldText("solano"));
	});
});

describe("findText", () => {
	it.each([
		{ text: "Mira Solène", query: "solene", marked: "Solène" },
		{ text: "Mira Sole\u0300ne live", query: "solene", marked: "Sole\u0300ne" },
		{ text: "Après Minuit", query: " MIN ", marked: "Min" },
	])("marks $marked in $text", ({ text, query, marked }) => {
		const found = findText(text, query);
		expect(found && text.slice(found.start, found.end)).toBe(marked);
	});

	it.each(["", "  ", "zzz"])("marks nothing for %j", (query) => {
		expect(findText("Après Minuit", query)).toBeNull();
	});
});
