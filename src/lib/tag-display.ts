import { useSyncExternalStore } from "react";
import { z } from "zod";
import type { Device } from "#/lib/api.ts";
import { TAG_SEP } from "#/lib/tag-tree.ts";

/**
 * How a tag is shown where it is named: its last level (`House`), its whole path
 * (`Genre › House`), or its icon (an emoji) alone when it has one, else its last level. Every way
 * shows its icon when it has one, and the whole path on hover.
 */
export const TAG_DISPLAYS = ["leaf", "path", "icon"] as const;

export type TagDisplay = (typeof TAG_DISPLAYS)[number];

export const TAG_DISPLAY_LABELS: Record<TagDisplay, string> = {
	leaf: "Last level",
	path: "Whole path",
	icon: "Icon only",
};

/**
 * How a tag set to `display` is shown in this layout. A phone never shows the icon alone, as nothing
 * hovers there to read the hint.
 */
export const displayIn = (layout: "phone" | "wide", display: TagDisplay): TagDisplay =>
	layout === "phone" && display === "icon" ? "leaf" : display;

/** The parts of the app that name tags, each shown its own way. */
export const TAG_SECTIONS = {
	songs: { label: "Song rows", default: "icon" },
	rules: { label: "Rules and filters", default: "leaf" },
	pickers: { label: "Tag pickers", default: "path" },
	search: { label: "Search", default: "leaf" },
	smartNames: { label: "Smart playlist names", default: "icon" },
	tagging: { label: "Tagging strip and paint", default: "leaf" },
	tagKeys: { label: "Tag keys", default: "leaf" },
	tagPages: { label: "Tag pages", default: "leaf" },
	history: { label: "History and changes", default: "path" },
} as const satisfies Record<string, { label: string; default: TagDisplay }>;

export type TagSection = keyof typeof TAG_SECTIONS;

export const TAG_SECTION_IDS = Object.keys(TAG_SECTIONS) as TagSection[];

/** The parts of the app a device has that name tags: one that only streams has no keys to press. */
export const tagSectionsOn = (songs: Device["songs"]): readonly TagSection[] =>
	TAG_SECTION_IDS.filter((section) => songs === "folder" || section !== "tagKeys");

export type TagDisplays = Record<TagSection, TagDisplay>;

export const DEFAULT_TAG_DISPLAYS: TagDisplays = Object.fromEntries(
	TAG_SECTION_IDS.map((section) => [section, TAG_SECTIONS[section].default]),
) as TagDisplays;

const displaySchema = z.enum(TAG_DISPLAYS);

/**
 * What this computer keeps: a section left out, or one this build does not know, is skipped and
 * the defaults fill in.
 */
const storedSchema = z.record(z.string(), z.unknown());

/** The kept choices, read leniently: anything unreadable is the section's default. */
export function parseTagDisplays(raw: string | null): TagDisplays {
	if (raw === null) {
		return DEFAULT_TAG_DISPLAYS;
	}
	let stored: Record<string, unknown>;
	try {
		stored = storedSchema.parse(JSON.parse(raw));
	} catch {
		return DEFAULT_TAG_DISPLAYS;
	}
	const out = { ...DEFAULT_TAG_DISPLAYS };
	for (const section of TAG_SECTION_IDS) {
		const kept = displaySchema.safeParse(stored[section]);
		if (kept.success) {
			out[section] = kept.data;
		}
	}
	return out;
}

/** A tag's path as words: `Genre › House › Deep`. */
export function tagHierarchy(path: string): string {
	return path.split(TAG_SEP).join(" › ");
}

/** Kept on this computer only. */
const KEY = "manplay.tag-display";

function load(): TagDisplays {
	try {
		return parseTagDisplays(localStorage.getItem(KEY));
	} catch {
		return DEFAULT_TAG_DISPLAYS;
	}
}

let displays = load();
const listeners = new Set<() => void>();

function keep(next: TagDisplays) {
	displays = next;
	try {
		localStorage.setItem(KEY, JSON.stringify(next));
	} catch {
		// Not remembered; the choice still holds until the app closes.
	}
	for (const listener of listeners) {
		listener();
	}
}

export function setTagDisplay(section: TagSection, display: TagDisplay) {
	keep({ ...displays, [section]: display });
}

/** Every section back to how it is shown out of the box. */
export function resetTagDisplays() {
	keep(DEFAULT_TAG_DISPLAYS);
}

/** How tags are shown in every section, as chosen on this computer. */
export function useTagDisplays(): TagDisplays {
	return useSyncExternalStore(
		(listener) => {
			listeners.add(listener);
			return () => listeners.delete(listener);
		},
		() => displays,
		() => DEFAULT_TAG_DISPLAYS,
	);
}
