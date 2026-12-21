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

/** Every symbol the app ever drew, and the emoji it reads as now (`labels::SYMBOL_EMOJI`). */
export const SYMBOL_EMOJI: ReadonlyMap<string, string> = new Map([
	["music", "🎵"],
	["headphones", "🎧"],
	["mic", "🎤"],
	["disc-3", "💿"],
	["audio-lines", "🎶"],
	["speaker", "🔊"],
	["radio", "📻"],
	["piano", "🎹"],
	["guitar", "🎸"],
	["drum", "🥁"],
	["flame", "🔥"],
	["moon", "🌙"],
]);

const emojiIconSchema = z.object({
	kind: z.literal("emoji"),
	emoji: z.string().trim().min(1).max(32),
});

/** A symbol, the picture builds from before icons were emoji only drew, as the same emoji. */
const symbolIconSchema = z
	.object({ kind: z.literal("symbol"), symbol: z.string() })
	.transform((kept, ctx): z.output<typeof emojiIconSchema> => {
		const emoji = SYMBOL_EMOJI.get(kept.symbol);
		if (emoji === undefined) {
			ctx.issues.push({ code: "custom", message: "Not an icon this app has", input: kept });
			return z.NEVER;
		}
		return { kind: "emoji", emoji };
	});

/**
 * A tag's icon: one emoji, shown in place of its name. Older builds may also have kept a symbol;
 * it reads as its emoji, and one `SYMBOL_EMOJI` does not name does not parse (no icon).
 */
export const tagIconSchema = z.union([emojiIconSchema, symbolIconSchema]);

export type TagIcon = z.output<typeof tagIconSchema>;
