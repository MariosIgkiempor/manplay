import {
	AudioLines,
	Disc3,
	Drum,
	Flame,
	Guitar,
	Headphones,
	type LucideIcon,
	Mic,
	Moon,
	Music,
	Piano,
	Radio,
	Speaker,
} from "lucide-react";
import type { Tag, TagIcon } from "#/lib/api.ts";

/**
 * The app's own symbols a tag can show, by the name stored for it. Names are stored and shared
 * between devices: never rename or remove one, only add.
 */
export const TAG_SYMBOLS: ReadonlyMap<string, LucideIcon> = new Map<string, LucideIcon>([
	["music", Music],
	["headphones", Headphones],
	["mic", Mic],
	["disc-3", Disc3],
	["audio-lines", AudioLines],
	["speaker", Speaker],
	["radio", Radio],
	["piano", Piano],
	["guitar", Guitar],
	["drum", Drum],
	["flame", Flame],
	["moon", Moon],
]);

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

/** The symbol an icon draws, or `null` for an emoji or a symbol this build does not have. */
export function symbolOf(icon: TagIcon): LucideIcon | null {
	return icon.kind === "symbol" ? (TAG_SYMBOLS.get(icon.symbol) ?? null) : null;
}

/** Whether this build can draw the icon; one it cannot leaves the tag showing its name. */
export function canDraw(icon: TagIcon | null): icon is TagIcon {
	return icon !== null && (icon.kind === "emoji" || symbolOf(icon) !== null);
}

/** Tags with an icon this build can draw, by lower-case path. */
export function iconsByTag(tags: readonly Tag[]): ReadonlyMap<string, TagIcon> {
	const out = new Map<string, TagIcon>();
	for (const t of tags) {
		if (canDraw(t.icon)) {
			out.set(t.name.toLowerCase(), t.icon);
		}
	}
	return out;
}
