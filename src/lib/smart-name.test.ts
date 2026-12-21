import { describe, expect, it } from "vitest";
import { z } from "zod";
import { namePartSchema, nameTemplateSchema, namingSchema, type SmartRules } from "#/lib/api.ts";
import { nameParts, nameText } from "#/lib/smart-name.ts";
import shared from "#/lib/smart-name-cases.json" with { type: "json" };

/** The cases Rust runs too (`smart_name.rs`), read through the same schemas as the backend's data. */
const fixture = z
	.object({
		templates: z.array(nameTemplateSchema),
		cases: z.array(
			z.object({
				name: z.string(),
				naming: namingSchema,
				rules: z.custom<SmartRules>(),
				expect: z.array(namePartSchema).nullable(),
				text: z.string().nullable(),
			}),
		),
	})
	.parse(shared);

describe("smart playlist names", () => {
	it.each(fixture.cases.map((c) => [c.name, c] as const))("%s", (_, c) => {
		const parts = nameParts(c.rules, c.naming, fixture.templates);
		expect(parts).toEqual(c.expect);
		expect(parts && nameText(parts)).toEqual(c.text);
	});
});

describe("name templates", () => {
	it.each([
		["a slot and words", { id: "a", name: "A", pieces: [{ tag: "x" }, { text: " y" }] }, true],
		["no slot", { id: "a", name: "A", pieces: [{ text: "x" }] }, false],
		["a blank name", { id: "a", name: "  ", pieces: [{ tag: "x" }] }, false],
		["an id with a space", { id: "a b", name: "A", pieces: [{ tag: "x" }] }, false],
		["an empty id", { id: "", name: "A", pieces: [{ tag: "x" }] }, false],
	])("%s", (_, value, ok) => {
		expect(nameTemplateSchema.safeParse(value).success).toBe(ok);
	});
});
