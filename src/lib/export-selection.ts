import { type ComputedKey, DEFAULT_FOLDER_FILE_NAMES, type ExportSelection } from "#/lib/api.ts";
import { TAG_SEP, type TagReach } from "#/lib/tag-tree.ts";

export const plural = (n: number, one: string, many = `${one}s`) =>
	`${n.toLocaleString()} ${n === 1 ? one : many}`;

/** The playlist name a tag gets in rekordbox and on a drive. */
export const tagPlaylistName = (tag: string) => tag.split(TAG_SEP).join(" › ");

export const EMPTY_SELECTION: ExportSelection = {
	playlists: [],
	tags: [],
	tagOnly: [],
	smart: [],
	computed: [],
	usbMode: "add",
	usbOutputs: {
		rekordbox: true,
		serato: false,
		virtualDj: false,
		gemini: false,
		playlistFolders: false,
		rekordboxFormats: { deviceLibrary: true, oneLibrary: true },
	},
	usbFolderFileNames: DEFAULT_FOLDER_FILE_NAMES,
};

/** A tag chosen for export, with how far its playlist reaches. */
export interface ChosenTag {
	name: string;
	reach: TagReach;
}

export function chosenTags(selection: ExportSelection): ChosenTag[] {
	return selection.tags.map((name) => ({ name, reach: exportTagReach(selection, name) }));
}

/** How far a chosen tag's playlist reaches: the tag alone, or its subtags' songs too. */
export function exportTagReach(selection: ExportSelection, tag: string): TagReach {
	const t = tag.toLowerCase();
	return selection.tagOnly.some((x) => x.toLowerCase() === t) ? "tagOnly" : "withSubtags";
}

export function withExportTagReach(
	selection: ExportSelection,
	tag: string,
	reach: TagReach,
): ExportSelection {
	const t = tag.toLowerCase();
	const rest = selection.tagOnly.filter((x) => x.toLowerCase() !== t);
	return { ...selection, tagOnly: reach === "tagOnly" ? [...rest, tag] : rest };
}

/** The selection with these tags chosen; a tag no longer chosen forgets its reach. */
export function withExportTags(selection: ExportSelection, tags: string[]): ExportSelection {
	const chosen = new Set(tags.map((t) => t.toLowerCase()));
	return {
		...selection,
		tags,
		tagOnly: selection.tagOnly.filter((t) => chosen.has(t.toLowerCase())),
	};
}

/** One thing a destination can be sent: a playlist, a smart playlist, or a tag as a playlist. */
export type SelectionItem =
	| { kind: "playlist"; id: number }
	| { kind: "smart"; id: number }
	/** One a "Group by" folder works out. */
	| { kind: "computed"; key: ComputedKey }
	| { kind: "tag"; name: string };

export function selectionIncludes(selection: ExportSelection, item: SelectionItem): boolean {
	switch (item.kind) {
		case "playlist":
			return selection.playlists.includes(item.id);
		case "smart":
			return selection.smart.includes(item.id);
		case "computed":
			return selection.computed.includes(item.key);
		case "tag":
			return selection.tags.includes(item.name);
	}
}

/** The selection with the item added, or taken out when it was there. */
export function toggleSelection(selection: ExportSelection, item: SelectionItem): ExportSelection {
	const on = selectionIncludes(selection, item);
	const flip = <T>(list: readonly T[], value: T) =>
		on ? list.filter((v) => v !== value) : [...list, value];
	switch (item.kind) {
		case "playlist":
			return { ...selection, playlists: flip(selection.playlists, item.id) };
		case "smart":
			return { ...selection, smart: flip(selection.smart, item.id) };
		case "computed":
			return { ...selection, computed: flip(selection.computed, item.key) };
		case "tag":
			return withExportTags(selection, flip(selection.tags, item.name));
	}
}
