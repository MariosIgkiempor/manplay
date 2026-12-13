import { z } from "zod";
import {
	type Bindings,
	type Chord,
	parseChord,
	reservedChord,
	SHORTCUTS,
	type ShortcutId,
} from "#/lib/shortcuts.ts";

/**
 * The key each tag has, by the tag's id (so a rename keeps it). One key names one tag. Kept on
 * this computer only, like the other shortcuts: keys suit the keyboard in front of you.
 */
export type TagKeys = ReadonlyMap<number, Chord>;

export const NO_TAG_KEYS: TagKeys = new Map();

const storedSchema = z.record(z.string(), z.string());

/** Tag keys read back from storage; an entry that cannot be read is dropped on its own. */
export function parseTagKeys(json: string | null): TagKeys {
	if (json === null) {
		return NO_TAG_KEYS;
	}
	let raw: unknown;
	try {
		raw = JSON.parse(json);
	} catch {
		return NO_TAG_KEYS;
	}
	const parsed = storedSchema.safeParse(raw);
	if (!parsed.success) {
		return NO_TAG_KEYS;
	}
	let keys: TagKeys = NO_TAG_KEYS;
	for (const [id, text] of Object.entries(parsed.data)) {
		const tagId = Number(id);
		const chord = parseChord(text);
		if (Number.isSafeInteger(tagId) && chord !== null) {
			keys = setTagKey(keys, tagId, chord);
		}
	}
	return keys;
}

export function serializeTagKeys(keys: TagKeys): string {
	return JSON.stringify(Object.fromEntries(keys));
}

/** Gives `tagId` the key `chord`, taking it from any tag that had it. */
export function setTagKey(keys: TagKeys, tagId: number, chord: Chord): TagKeys {
	const next = new Map([...keys].filter(([id, k]) => id !== tagId && k !== chord));
	next.set(tagId, chord);
	return next;
}

/** Takes the key off `tagId`. */
export function clearTagKey(keys: TagKeys, tagId: number): TagKeys {
	const next = new Map(keys);
	next.delete(tagId);
	return next;
}

/** The tag a chord belongs to, or null. */
export function tagOnKey(keys: TagKeys, chord: Chord): number | null {
	for (const [id, k] of keys) {
		if (k === chord) {
			return id;
		}
	}
	return null;
}

/** Only the keys of tags that still exist: a deleted tag's id may be given to a new one later. */
export function keepTagKeys(keys: TagKeys, tagIds: ReadonlySet<number>): TagKeys {
	const kept = new Map([...keys].filter(([id]) => tagIds.has(id)));
	return kept.size === keys.size ? keys : kept;
}

/**
 * The shortcuts a tag key would share its chord with: tag keys listen across the app and in song
 * lists, so app and list shortcuts. The grid editor's keys are left out: while it is shown they
 * come first, and the rest of the time the tag key is free to work.
 */
export function shortcutsOnKey(bindings: Bindings, chord: Chord): ShortcutId[] {
	return SHORTCUTS.filter(
		(s) => (s.scope === "app" || s.scope === "list") && (bindings.get(s.id) ?? []).includes(chord),
	).map((s) => s.id);
}

/** What the system does with a chord a tag key would take, or null. */
export function reservedForTagKey(chord: Chord): string | null {
	return reservedChord(chord, { everywhere: true });
}

/**
 * Whether a tag key adds the tag or takes it off: off when every song has it already, else on for
 * all of them, so a mixed selection first gets it everywhere.
 */
export function tagKeyAdds(tags: readonly (readonly string[])[], name: string): boolean {
	const lower = name.toLowerCase();
	return !(tags.length > 0 && tags.every((own) => own.some((t) => t.toLowerCase() === lower)));
}
