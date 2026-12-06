import { z } from "zod";

/*
 * What a tag, playlist or smart playlist carries besides its name (`labels.rs`). Kept apart from
 * `api.ts` so code without the backend (the harness) can check values too.
 */

/** The name an item is exported as onto drives and servers, in place of its own. */
export const exportNameSchema = z
	.string()
	.trim()
	.min(1)
	.max(200)
	// biome-ignore lint/suspicious/noControlCharactersInRegex: line breaks and tabs are what it refuses
	.regex(/^[^\u0000-\u001f\u007f]*$/, "One line, without tabs");

export type ExportName = z.infer<typeof exportNameSchema>;

/** One of the app's own symbols by name, or an emoji; shown in place of a tag's name. */
export const tagIconSchema = z.discriminatedUnion("kind", [
	z.object({
		kind: z.literal("symbol"),
		symbol: z
			.string()
			.min(1)
			.max(40)
			.regex(/^[a-z0-9-]+$/),
	}),
	z.object({ kind: z.literal("emoji"), emoji: z.string().trim().min(1).max(32) }),
]);

export type TagIcon = z.infer<typeof tagIconSchema>;
