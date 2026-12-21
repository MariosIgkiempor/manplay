import type { Tag, TagIcon } from "#/lib/api.ts";

/** Emoji offered with one press; any other can be typed or pasted. */
export const EMOJI_CHOICES: readonly string[] = [
	"🔥",
	"⚡",
	"🎧",
	"🎤",
	"🎹",
	"🥁",
	"🎸",
	"🎷",
	"🎺",
	"💿",
	"🌙",
	"🌅",
];

const PICTURE = /\p{Extended_Pictographic}|\p{Regional_Indicator}|⃣/u;

/** The one emoji in `text` (spaces around it ignored), or `null` when it holds none or more. */
export function parseEmoji(text: string): string | null {
	const trimmed = text.trim();
	if (trimmed === "" || /[\s\p{L}]/u.test(trimmed)) {
		return null;
	}
	const pictures = [...new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(trimmed)];
	const only = pictures.length === 1 ? pictures[0]?.segment : undefined;
	return only !== undefined && PICTURE.test(only) ? only : null;
}

/** Tags with an icon, by lower-case path. */
export function iconsByTag(tags: readonly Tag[]): ReadonlyMap<string, TagIcon> {
	const out = new Map<string, TagIcon>();
	for (const t of tags) {
		if (t.icon !== null) {
			out.set(t.name.toLowerCase(), t.icon);
		}
	}
	return out;
}
