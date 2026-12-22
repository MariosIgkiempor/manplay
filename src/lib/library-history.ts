/**
 * The edit history in words: what one stored edit did ("Tagged with Deep", "Title: A → B"), and
 * the edits gathered into the moments they were made in, one device at a time.
 */

import {
	type EditHistoryEntry,
	type HistoryDevice,
	namingSchema,
	tagIconSchema,
} from "#/lib/api.ts";
import { PAD_LETTERS, stamp } from "#/lib/cues.ts";
import { listNames } from "#/lib/names.ts";
import { type FieldDiff, fieldDiff } from "#/lib/tag-change.ts";
import { TAG_GROUPS } from "#/lib/tag-fields.ts";

/** Whether an edit put something in, took something out, or changed what was there. */
export type EditTone = "add" | "remove" | "change";

/** One edit, in words. */
export interface EditDescription {
	/** What happened, e.g. "Tagged with" or "Title". */
	label: string;
	/** The tag the words end with, by its full path, for a song put in or taken out of one. */
	tag?: string;
	/** For a changed value: what it was and what it became, as shown. */
	from: string | null;
	to: string | null;
	tone: EditTone;
	/** The values are file paths, shown as paths are elsewhere. */
	path?: true;
}

/** The kinds of things the shared library's log changes, as the history's filter names them. */
export const KIND_LABELS: Readonly<Record<string, string>> = {
	song_tags: "Song tags",
	track_tag: "Songs in tags",
	playlist_track: "Songs in playlists",
	tag: "Tags",
	playlist: "Playlists",
	smart_playlist: "Smart playlists",
	smart_folder: "Smart playlist folders",
	analysis: "BPM, key and grid",
	cues: "Cues",
	file: "Files",
	tag_custom: "Tag Database",
	library_setting: "Library settings",
};

const SONG_FIELD_LABELS: ReadonlyMap<string, string> = new Map([
	...TAG_GROUPS.flatMap((group) => group.fields.map((field) => [field.id, field.label] as const)),
	["cover", "Cover"],
]);

const ANALYSIS_LABELS: Readonly<Record<string, string>> = {
	bpm: "BPM",
	key: "Key",
	grid_bpm: "Beat grid BPM",
	first_beat: "First beat",
	bar_offset: "Bar start",
	duration: "Length analyzed",
	version: "Analysis version",
};

/** The yes-or-no analysis fields, as what turning each on or off means. */
const ANALYSIS_FLAGS: Readonly<Record<string, readonly [on: string, off: string]>> = {
	bpm_hand: ["Set the BPM by hand", "BPM back to the analyzed one"],
	key_hand: ["Set the key by hand", "Key back to the analyzed one"],
	grid_hand: ["Set the beat grid by hand", "Beat grid back to the analyzed one"],
	bpm_edited: ["Edited the BPM", "BPM no longer edited"],
	key_edited: ["Edited the key", "Key no longer edited"],
	grid_edited: ["Edited the beat grid", "Beat grid no longer edited"],
};

function describeAnalysis(entry: EditHistoryEntry): EditDescription {
	const flag = ANALYSIS_FLAGS[entry.field];
	if (flag !== undefined) {
		return entry.value === true ? said(flag[0], "change") : said(flag[1], "change");
	}
	return changed(ANALYSIS_LABELS[entry.field] ?? entry.field, entry);
}

/** A pad's or a memory cue's value in the log. */
interface CueValue {
	start: number;
	name?: string;
	main?: boolean;
}

/** A cue as it reads in the history: its time, and its name if it has one. */
const cueWords = (cue: CueValue) =>
	cue.name ? `${stamp(cue.start)} “${cue.name}”` : stamp(cue.start);

/** The cues in a pad's value or in the list of memory cues. */
function cuesIn(value: unknown): CueValue[] {
	const list = Array.isArray(value) ? value : [value];
	return list.filter((cue): cue is CueValue => typeof cue?.start === "number");
}

/** A pad or the start cue set, moved, renamed or cleared. */
function describeCues(entry: EditHistoryEntry): EditDescription {
	const letter = PAD_LETTERS[Number(entry.field.replace("pad_", ""))];
	const now = cuesIn(entry.value);
	const before = cuesIn(entry.previous);
	const startOnly = [...now, ...before].every((cue) => cue.main === true);
	const which = letter ? `hot cue ${letter}` : startOnly ? "the start cue" : "the memory cues";
	if (now.length === 0) {
		return said(`Cleared ${which}`, "remove");
	}
	const words = (cues: CueValue[]) => cues.map(cueWords).join(", ");
	if (words(now) === words(before)) {
		return said(`Changed the color of ${which}`, "change");
	}
	return {
		label: letter ? `Hot cue ${letter}` : startOnly ? "Start cue" : "Memory cues",
		from: before.length > 0 ? words(before) : null,
		to: words(now),
		tone: "change",
	};
}

const FILE_LABELS: Readonly<Record<string, string>> = {
	size: "File size",
	duration_ms: "Length",
	bitrate: "Bit rate",
	sample_rate: "Sample rate",
};

const ITEM_NOUN: Readonly<Record<string, string>> = {
	tag: "tag",
	playlist: "playlist",
	smart_playlist: "smart playlist",
	smart_folder: "folder",
};

/** Whether an edit is to one of the things that go by a name of their own. */
function isItemEdit(
	entry: EditHistoryEntry,
): entry is EditHistoryEntry & { kind: Exclude<ItemKind, "tag_custom"> } {
	return entry.kind in ITEM_NOUN;
}

/** A stored value as it reads in the history. */
export function formatValue(value: unknown): string {
	if (value === null || value === undefined || value === "") {
		return "(empty)";
	}
	if (typeof value === "boolean") {
		return value ? "yes" : "no";
	}
	if (typeof value === "number") {
		return Number.isInteger(value) ? value.toLocaleString() : value.toFixed(2);
	}
	if (typeof value === "string") {
		return value;
	}
	if (Array.isArray(value)) {
		return value.map(formatValue).join(", ");
	}
	return JSON.stringify(value);
}

function quoted(name: string | null): string {
	return name === null || name === "" ? "a deleted one" : `“${name}”`;
}

function changed(label: string, entry: EditHistoryEntry): EditDescription {
	return {
		label,
		from: entry.previous === null ? null : formatValue(entry.previous),
		to: formatValue(entry.value),
		tone: "change",
	};
}

function said(label: string, tone: EditTone): EditDescription {
	return { label, from: null, to: null, tone };
}

/** A tag, playlist or smart playlist made or renamed; `named` puts its name in the words. */
function describeNaming(entry: EditHistoryEntry, noun: string, named: boolean): EditDescription {
	if (entry.previous !== null) {
		return changed(named ? `Renamed the ${noun}` : "Name", entry);
	}
	return named
		? said(`Made the ${noun} ${quoted(formatValue(entry.value))}`, "add")
		: said(`New ${noun}`, "add");
}

/**
 * A tag, playlist or smart playlist: made, renamed, removed, brought back, merged, its rules.
 * `named` puts its name in the words, for where nothing around the line says which one it is.
 */
function describeItem(entry: EditHistoryEntry, named: boolean): EditDescription {
	const noun = ITEM_NOUN[entry.kind] ?? entry.kind;
	const which = named ? ` ${quoted(entry.itemName)}` : "";
	switch (entry.field) {
		case "name":
			return describeNaming(entry, noun, named);
		case "_delete":
			return entry.value === false
				? said(`Brought back the ${noun}${which}`, "add")
				: said(`Deleted the ${noun}${which}`, "remove");
		case "_merge":
			return said(`Merged the ${noun}${which} into another`, "change");
		case "rules":
			return said(`Changed the rules${named ? ` of${which}` : ""}`, "change");
		default:
			return describeLabel(entry, noun, which);
	}
}

/** What an item carries besides its name: an icon, one-of, export name, naming. */
function describeLabel(entry: EditHistoryEntry, noun: string, which: string): EditDescription {
	switch (entry.field) {
		case "icon":
			return labelChange(which ? `Icon of${which}` : "Icon", entry, iconWords, "the name");
		case "one_of":
			return oneOfChange(entry, which);
		case "export_name":
			return labelChange(
				which ? `Export name of${which}` : "Export name",
				entry,
				formatValue,
				"its own name",
			);
		case "naming":
			return labelChange(which ? `Naming of${which}` : "Naming", entry, namingWords, "by hand");
		default:
			return describeFolder(entry, which) ?? changed(`${noun} ${entry.field}`, entry);
	}
}

/** Where a smart playlist or a folder is, and what a "Group by" folder groups by. */
function describeFolder(entry: EditHistoryEntry, which: string): EditDescription | null {
	const it = which || " it";
	switch (entry.field) {
		// Folders and tags are kept by ids, so the words say what was done and not which.
		case "folder":
		case "parent":
			return entry.value === null
				? said(`Took${it} out of its folder`, "change")
				: said(`Put${it} in a folder`, "change");
		case "pos":
			return said(`Moved${it} up or down`, "change");
		case "group_by":
			return said(`Changed what${it} groups by`, "change");
		default:
			return null;
	}
}

/** A tag's subtags made one per song, or let be several again; `which` names the tag or is "". */
function oneOfChange(entry: EditHistoryEntry, which: string): EditDescription {
	const subtags = which === "" ? "its subtags" : `the subtags of${which}`;
	return entry.value === true
		? said(`Made ${subtags} one per song`, "change")
		: said(`Let songs have several of ${subtags} again`, "change");
}

/** A tag's icon (`labels::TagIcon` as JSON) as its emoji, a symbol from an older build too. */
function iconWords(value: unknown): string {
	const icon = tagIconSchema.safeParse(value);
	return icon.success ? icon.data.emoji : formatValue(value);
}

/** How a smart playlist is named (`smart_name::Naming` as JSON), in words. */
function namingWords(value: unknown): string {
	const naming = namingSchema.safeParse(value);
	if (!naming.success) {
		return formatValue(value);
	}
	const icons = naming.data.kind !== "byHand" && naming.data.icons ? ", with icons" : "";
	switch (naming.data.kind) {
		case "byHand":
			return "By hand";
		case "generated":
			return `After its tags${icons}`;
		case "template":
			return `After a template${icons}`;
	}
}

/** An icon or export name set or taken away; taken away, the item goes by `instead` again. */
function labelChange(
	label: string,
	entry: EditHistoryEntry,
	words: (value: unknown) => string,
	instead: string,
): EditDescription {
	const say = (value: unknown) => (value === null || value === undefined ? instead : words(value));
	return {
		label,
		from: entry.previous === null ? null : say(entry.previous),
		to: say(entry.value),
		tone: "change",
	};
}

/** A song put into or taken out of a tag or playlist, or moved within a playlist. */
function describeMembership(entry: EditHistoryEntry): EditDescription {
	const where = quoted(entry.itemName);
	if (entry.field === "present") {
		const on = entry.value === true;
		if (entry.kind === "track_tag") {
			return taggedWith(entry.itemName, on);
		}
		return on
			? said(`Added to the playlist ${where}`, "add")
			: said(`Taken out of the playlist ${where}`, "remove");
	}
	if (entry.field === "pos") {
		return said(`Moved within the playlist ${where}`, "change");
	}
	return changed(entry.field, entry);
}

/** A song put in or taken out of a tag, the tag named apart from the words while it has a name. */
function taggedWith(tag: string | null, on: boolean): EditDescription {
	const verb = on ? "Tagged with" : "Untagged from";
	const tone = on ? "add" : "remove";
	return tag === null || tag === ""
		? said(`${verb} ${quoted(tag)}`, tone)
		: { ...said(verb, tone), tag };
}

function describeFile(entry: EditHistoryEntry): EditDescription {
	switch (entry.field) {
		case "path":
			return entry.previous === null
				? said(`File at ${formatValue(entry.value)}`, "add")
				: { ...changed("File", entry), path: true };
		case "present":
			return entry.value === false
				? said("Removed from the library", "remove")
				: said("Added to the library", "add");
		default:
			return changed(FILE_LABELS[entry.field] ?? entry.field, entry);
	}
}

/** One edit in words. */
export function describeEdit(entry: EditHistoryEntry): EditDescription {
	switch (entry.kind) {
		case "tag":
		case "playlist":
		case "smart_playlist":
		case "smart_folder":
			return describeItem(entry, true);
		case "track_tag":
		case "playlist_track":
			return describeMembership(entry);
		case "song_tags":
			return entry.field === "cover"
				? said("Changed the cover", "change")
				: changed(SONG_FIELD_LABELS.get(entry.field) ?? entry.field, entry);
		case "analysis":
			return describeAnalysis(entry);
		case "cues":
			return describeCues(entry);
		case "file":
			return describeFile(entry);
		case "tag_custom":
			return entry.value === false
				? said(`Took “${entry.item}” out of the Tag Database`, "remove")
				: said(`Put “${entry.item}” in the Tag Database`, "add");
		case "library_setting":
			return entry.setting === null ? changed(entry.item, entry) : { ...entry.setting };
		default:
			return changed(`${entry.kind} ${entry.field}`, entry);
	}
}

/** What an edit is about, as a heading for its line: the song, else the tag or playlist. */
export function subjectOf(entry: EditHistoryEntry): string {
	if (entry.song !== null) {
		const title = entry.song.title ?? "A song no longer in the library";
		return entry.song.artist ? `${title} — ${listNames(entry.song.artist)}` : title;
	}
	if (entry.itemName !== null && entry.itemName !== "") {
		return entry.itemName;
	}
	return KIND_LABELS[entry.kind] ?? entry.kind;
}

/** Edits a device made in one go (one action here, or one sync bringing them in). */
export interface EditGroup {
	key: string;
	/** Unix seconds of its newest edit. */
	at: number;
	device: HistoryDevice;
	batch: number | null;
	entries: EditHistoryEntry[];
}

/** Edits further apart than this are separate moments. */
export const GROUP_GAP_SECONDS = 2;

/** Gathers edits (newest first) into the moments they were made in. */
export function groupEdits(entries: readonly EditHistoryEntry[]): EditGroup[] {
	const groups: EditGroup[] = [];
	for (const entry of entries) {
		const last = groups.at(-1);
		const oldest = last?.entries.at(-1);
		if (
			last &&
			oldest &&
			last.device.id === entry.device.id &&
			last.batch === entry.batch &&
			(entry.batch !== null || oldest.at - entry.at <= GROUP_GAP_SECONDS)
		) {
			last.entries.push(entry);
		} else {
			groups.push({
				key: `${entry.n}`,
				at: entry.at,
				device: entry.device,
				batch: entry.batch,
				entries: [entry],
			});
		}
	}
	return groups;
}

/** The songs one edit to a tag or playlist's songs was made to, gathered into one line. */
export interface SongsRun {
	key: string;
	/** What was done to them, e.g. "Added 6 songs". */
	label: string;
	/** The same around one song's name: "Added" and "", or "Moved" and "within it". */
	verb: string;
	after: string;
	tone: EditTone;
	songs: EditHistoryEntry[];
}

/** One song's edits within a moment. */
export interface SongBlock {
	kind: "song";
	key: string;
	/** The song's name as a heading (`subjectOf` its first edit). */
	title: string;
	trackId: number | null;
	edits: EditHistoryEntry[];
}

/** One tag, playlist, smart playlist or folder's edits within a moment, its songs' gathered by what was done. */
export interface ItemBlock {
	kind: "item";
	key: string;
	itemKind: "tag" | "playlist" | "smart_playlist" | "smart_folder" | "tag_custom";
	title: string;
	/** A tag's full path while it has a name, for its heading to name it as tags are named. */
	tag: string | null;
	edits: EditHistoryEntry[];
	songs: SongsRun[];
}

export type EditBlock = SongBlock | ItemBlock;

const MEMBERSHIP_OF: Readonly<Record<string, "tag" | "playlist">> = {
	track_tag: "tag",
	playlist_track: "playlist",
};

function songs(count: number): string {
	return count === 1 ? "1 song" : `${count.toLocaleString()} songs`;
}

/** What was done to a run of songs in a tag or playlist, as the words around the songs. */
function runWords(
	kind: "tag" | "playlist",
	field: string,
	on: boolean,
): [verb: string, after: string] {
	if (field === "pos") {
		return ["Moved", "within it"];
	}
	if (kind === "tag") {
		return [on ? "Tagged" : "Untagged", ""];
	}
	return [on ? "Added" : "Took out", ""];
}

/** The name of the tag or playlist an edit belongs under, null once it has none. */
function itemName(entry: EditHistoryEntry): string | null {
	if (entry.itemName !== null && entry.itemName !== "") {
		return entry.itemName;
	}
	if (entry.field === "name" && typeof entry.value === "string" && entry.value !== "") {
		return entry.value;
	}
	return null;
}

interface ItemOf {
	key: string;
	kind: ItemKind;
	title: string;
	tag: string | null;
}

function itemFor(key: string, kind: ItemKind, noun: string, entry: EditHistoryEntry): ItemOf {
	const name = itemName(entry);
	return { key, kind, title: name ?? `A deleted ${noun}`, tag: kind === "tag" ? name : null };
}

type ItemKind = ItemBlock["itemKind"];

/** The tag or playlist an edit belongs under, with its key and name; `null` for a song's own edit. */
function itemOf(entry: EditHistoryEntry): ItemOf | null {
	const parentKind = MEMBERSHIP_OF[entry.kind];
	if (parentKind !== undefined) {
		const parent = entry.item.split("/")[0] ?? entry.item;
		return itemFor(`${parentKind}/${parent}`, parentKind, parentKind, entry);
	}
	if (isItemEdit(entry)) {
		const noun = ITEM_NOUN[entry.kind] ?? entry.kind;
		return itemFor(`${entry.kind}/${entry.item}`, entry.kind, noun, entry);
	}
	if (entry.kind === "tag_custom") {
		return { key: "tag_custom", kind: "tag_custom", title: "Tag Database", tag: null };
	}
	return null;
}

/** Puts a song put in, taken out of or moved within `block` on the line for the same doing. */
function addToRun(block: ItemBlock, entry: EditHistoryEntry): void {
	const moved = entry.field === "pos";
	const on = entry.value === true;
	const key = moved ? "pos" : `${entry.field}/${on}`;
	const run = block.songs.find((r) => r.key === key);
	if (run) {
		run.songs.push(entry);
		return;
	}
	const tone: EditTone = moved ? "change" : on ? "add" : "remove";
	block.songs.push({ key, label: "", verb: "", after: "", tone, songs: [entry] });
}

/** Names each of `block`'s song lines by what was done and to how many. */
function labelRuns(block: ItemBlock): void {
	const kind = block.itemKind === "tag" ? "tag" : "playlist";
	for (const run of block.songs) {
		const first = run.songs[0];
		const [verb, after] = runWords(kind, first?.field ?? "present", first?.value === true);
		run.verb = verb;
		run.after = after;
		run.label = [verb, songs(run.songs.length), after].filter((word) => word !== "").join(" ");
	}
}

/**
 * A moment's edits (newest first) gathered by what they are about: each song with its own edits,
 * each tag or playlist with its edits and the songs put in or taken out of it, in the order each
 * first comes up.
 */
export function blockEdits(entries: readonly EditHistoryEntry[]): EditBlock[] {
	const blocks = new Map<string, EditBlock>();
	for (const entry of entries) {
		const item = itemOf(entry);
		if (item === null) {
			addToSong(blocks, entry);
		} else {
			addToItem(blocks, item, entry);
		}
	}
	const all = [...blocks.values()];
	for (const block of all) {
		if (block.kind === "item") {
			labelRuns(block);
		}
	}
	return all;
}

function addToItem(
	blocks: Map<string, EditBlock>,
	item: NonNullable<ReturnType<typeof itemOf>>,
	entry: EditHistoryEntry,
): void {
	const found = blocks.get(item.key);
	const block: ItemBlock =
		found?.kind === "item"
			? found
			: {
					kind: "item",
					key: item.key,
					itemKind: item.kind,
					title: item.title,
					tag: item.tag,
					edits: [],
					songs: [],
				};
	blocks.set(item.key, block);
	if (MEMBERSHIP_OF[entry.kind] === undefined) {
		block.edits.push(entry);
	} else {
		addToRun(block, entry);
	}
}

function addToSong(blocks: Map<string, EditBlock>, entry: EditHistoryEntry): void {
	const key = entry.song === null ? `${entry.kind}/${entry.item}` : `song/${entry.song.audioFp}`;
	const found = blocks.get(key);
	if (found?.kind === "song") {
		found.edits.push(entry);
		return;
	}
	const trackId = entry.song?.trackId ?? null;
	blocks.set(key, { kind: "song", key, title: subjectOf(entry), trackId, edits: [entry] });
}

/** How an edit reads inside its block, where the heading already says which song or tag it is. */
export function describeInBlock(entry: EditHistoryEntry): EditDescription {
	if (isItemEdit(entry)) {
		return describeItem(entry, false);
	}
	if (entry.kind === "tag_custom") {
		return entry.value === false
			? said(`Took out “${entry.item}”`, "remove")
			: said(`Put in “${entry.item}”`, "add");
	}
	return describeEdit(entry);
}

/** A file moved or renamed, as path pieces before and after. */
export interface Move {
	key: string;
	from: string[];
	to: string[];
}

/** An edit said in words alone ("Tagged with Deep", "Set the BPM by hand"). */
export interface SaidEdit {
	entry: EditHistoryEntry;
	said: EditDescription;
}

/**
 * Edits to one song or tag, split the way a sync's review shows changes: values that changed as
 * field diffs (one per field, from what it held before the first edit to what the last left),
 * file moves as moves, and the rest in words.
 */
export interface EditChanges {
	said: SaidEdit[];
	fields: FieldDiff[];
	moves: Move[];
}

/** A stored value as tag text, empty as `null`. */
function textOf(value: unknown): string | null {
	return value === null || value === undefined || value === "" ? null : formatValue(value);
}

const pathPieces = (path: string) => path.split(/[\\/]/).filter((piece) => piece !== "");

type ValueChange = { from: string | null; to: string | null };

/**
 * Notes `entry`'s value change under its field. Edits come newest first, so a field seen before
 * keeps the newest value and takes this older edit's value before.
 */
function noteValue(
	values: Map<string, ValueChange>,
	entry: EditHistoryEntry,
	words: EditDescription,
) {
	// Tags keep their own field names, so list tags (artists, genres) split into their values.
	const field = entry.kind === "song_tags" ? entry.field : words.label;
	const newer = values.get(field);
	// A cue is stored as an object and a setting as its code; their words are what there is to show.
	const { from, to } =
		entry.kind === "cues" || entry.kind === "library_setting"
			? words
			: { from: textOf(entry.previous), to: textOf(entry.value) };
	values.set(field, { from, to: newer ? newer.to : to });
}

/** `entries` (newest first) split into words, field diffs and moves; `describe` words each one. */
export function changesOf(
	entries: readonly EditHistoryEntry[],
	describe: (entry: EditHistoryEntry) => EditDescription = describeEdit,
): EditChanges {
	const inWords: SaidEdit[] = [];
	const moves: Move[] = [];
	const values = new Map<string, ValueChange>();
	for (const entry of entries) {
		const words = describe(entry);
		if (words.to === null) {
			inWords.push({ entry, said: words });
		} else if (words.path === true && words.from !== null) {
			moves.push({ key: `${entry.n}`, from: pathPieces(words.from), to: pathPieces(words.to) });
		} else {
			noteValue(values, entry, words);
		}
	}
	const fields = [...values].flatMap(([field, { from, to }]) => fieldDiff(field, from, to) ?? []);
	return { said: inWords, fields, moves };
}
