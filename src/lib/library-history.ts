/**
 * The shared library's edit history as moments: the edits a device made in one sitting, or one
 * sync brought in, each gathered under the song, tag or playlist it is about.
 */

import {
	type EditHistoryEntry,
	type HistoryDevice,
	namingSchema,
	tagIconSchema,
} from "#/lib/api.ts";
import { type Cue, PAD_LETTERS, stamp } from "#/lib/cues.ts";
import { clock, type DeviceName, formatBytes } from "#/lib/format.ts";
import {
	type ChangeRow,
	countChanges,
	type Detail,
	gatherAlike,
	type HeldCount,
	type Moment,
	type NamedItemKind,
	NEW_ITEM,
	type Place,
	rowOp,
	type Subject,
} from "#/lib/moments.ts";
import { formatBpm } from "#/lib/musical-key.ts";
import type { Op } from "#/lib/ops.ts";
import type { SongLike } from "#/lib/song-facts.ts";
import { tagValueChange } from "#/lib/tag-change.ts";
import { TAG_GROUPS } from "#/lib/tag-fields.ts";
import { labelOf } from "#/lib/tag-preview.ts";
import { isUnchanged, type ValueChange } from "#/lib/value-change.ts";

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
	tag_custom: "Metadata",
	library_setting: "Library settings",
};

/** One field's edits in a moment as one: what it held before the first, and what the last left. */
interface FieldEdit {
	kind: string;
	item: string;
	field: string;
	previous: unknown;
	value: unknown;
	/** The last of the edits. */
	entry: EditHistoryEntry;
	/** The first of them. */
	first: EditHistoryEntry;
}

/** `entries` come newest first, so a field seen before takes this older edit's value before. */
function foldFields(entries: readonly EditHistoryEntry[]): FieldEdit[] {
	const fields = new Map<string, FieldEdit>();
	for (const entry of entries) {
		const { kind, item, field, previous, value } = entry;
		const key = `${kind}/${item}/${field}`;
		const later = fields.get(key);
		if (later === undefined) {
			fields.set(key, { kind, item, field, previous, value, entry, first: entry });
		} else {
			later.previous = previous;
			later.first = entry;
		}
	}
	return [...fields.values()];
}

const PUT_BACK = "Changed and put back";

/**
 * Whether something was put in and taken out again, or the other way round, so it is as it was.
 * The log may not know what was there before: then taking it out first says that it was.
 */
function isPutBack({ previous, value, entry, first }: FieldEdit): boolean {
	const heldBefore = typeof previous === "boolean" ? previous : first.value === false;
	return first !== entry && heldBefore === (value !== false);
}

/** A stored value as text; null when it is empty. */
function textOf(value: unknown): string | null {
	if (value === null || value === undefined || value === "") {
		return null;
	}
	if (typeof value === "boolean") {
		return value ? "Yes" : "No";
	}
	if (typeof value === "number") {
		return Number.isInteger(value) ? value.toLocaleString() : value.toFixed(2);
	}
	if (typeof value === "string") {
		return value;
	}
	return Array.isArray(value) ? value.map(textOf).join(", ") : JSON.stringify(value);
}

/** A detail for a value that changed; one changed and put back says so instead of vanishing. */
function valueDetail(field: string, change: ValueChange): Detail {
	return isUnchanged(change)
		? { kind: "note", field, text: PUT_BACK }
		: { kind: "value", field, change };
}

const wordsOf = (edit: FieldEdit, words: (value: unknown) => string | null) => ({
	was: words(edit.previous),
	now: words(edit.value),
});

const textChange = (edit: FieldEdit, words = textOf): ValueChange => ({
	type: "text",
	...wordsOf(edit, words),
});

const figureChange = (edit: FieldEdit, words: (value: number) => string): ValueChange => ({
	type: "figure",
	...wordsOf(edit, (value) => (typeof value === "number" ? words(value) : textOf(value))),
});

/** The tag, playlist or song a moment's edits are gathered under. */
interface Block {
	key: string;
	subject: Subject;
	edits: FieldEdit[];
	/** Songs put in, taken out of or moved within it, for a tag or playlist. */
	members: FieldEdit[];
}

const songOf = ({ song }: EditHistoryEntry): SongLike => ({
	title: song?.title ?? "A song no longer in the library",
	artist: song?.artist ?? "",
	trackId: song?.trackId ?? null,
});

const isNamedKind = (kind: string): kind is NamedItemKind => kind in NEW_ITEM;

/** What a song is put into, by the kind of the edit that does it. */
const HOLDER_OF: Readonly<Record<string, "tag" | "playlist">> = {
	track_tag: "tag",
	playlist_track: "playlist",
};

const holderId = (edit: Pick<FieldEdit, "item">) => edit.item.split("/")[0] ?? edit.item;

/** The item's name now, or the name this edit gave it. */
function itemName({ entry, field, value }: FieldEdit): string | null {
	return entry.itemName || (field === "name" ? textOf(value) : null);
}

/** What an edit is gathered under. */
function blockOf(edit: FieldEdit): Omit<Block, "edits" | "members"> {
	const { kind, item, entry } = edit;
	const holder = HOLDER_OF[kind];
	if (holder !== undefined) {
		const name = itemName(edit);
		return {
			key: `${holder}/${holderId(edit)}`,
			subject: { kind: "item", itemKind: holder, name },
		};
	}
	if (isNamedKind(kind)) {
		const subject: Subject = { kind: "item", itemKind: kind, name: itemName(edit) };
		return { key: `${kind}/${item}`, subject };
	}
	if (kind === "tag_custom") {
		return { key: kind, subject: { kind: "item", itemKind: "metadata", name: "Metadata" } };
	}
	if (kind === "library_setting") {
		return {
			key: kind,
			subject: { kind: "item", itemKind: "library_setting", name: "Library settings" },
		};
	}
	if (entry.song === null) {
		return { key: `${kind}/${item}`, subject: { kind: "item", itemKind: "other", name: kind } };
	}
	return { key: songKey(entry), subject: { kind: "song", song: songOf(entry) } };
}

const songKey = ({ song, item }: EditHistoryEntry) => `song/${song?.audioFp ?? item}`;

function addEdit(
	blocks: Map<string, Block>,
	at: Omit<Block, "edits" | "members">,
	edit: FieldEdit,
): void {
	const block = blocks.get(at.key) ?? { ...at, edits: [], members: [] };
	(HOLDER_OF[edit.kind] !== undefined && at.subject.kind === "item"
		? block.members
		: block.edits
	).push(edit);
	blocks.set(at.key, block);
}

/** A song put in a playlist is given its place there too: that is one change, not two. */
function withoutFirstPlaces(edits: readonly FieldEdit[]): FieldEdit[] {
	const joined = new Set(
		edits.filter((edit) => edit.field === "present").map((edit) => `${edit.kind}/${edit.item}`),
	);
	return edits.filter(
		(edit) =>
			HOLDER_OF[edit.kind] === undefined ||
			edit.field !== "pos" ||
			!joined.has(`${edit.kind}/${edit.item}`),
	);
}

/** The holders whose one change is one song put in or taken out: that is said under the song. */
function toldBySong(edits: readonly FieldEdit[]): ReadonlySet<string> {
	const touched = new Map<string, FieldEdit[]>();
	for (const edit of edits) {
		if (HOLDER_OF[edit.kind] !== undefined || isNamedKind(edit.kind)) {
			const { key } = blockOf(edit);
			touched.set(key, [...(touched.get(key) ?? []), edit]);
		}
	}
	return new Set(
		[...touched].flatMap(([key, [only, ...more]]) =>
			only !== undefined && more.length === 0 && only.field === "present" && only.entry.song
				? [key]
				: [],
		),
	);
}

function blocksOf(entries: readonly EditHistoryEntry[]): Block[] {
	const edits = withoutFirstPlaces(foldFields(entries));
	const bySong = toldBySong(edits);
	const blocks = new Map<string, Block>();
	for (const edit of edits) {
		const at = blockOf(edit);
		if (bySong.has(at.key)) {
			const subject: Subject = { kind: "song", song: songOf(edit.entry) };
			addEdit(blocks, { key: songKey(edit.entry), subject }, edit);
		} else {
			addEdit(blocks, at, edit);
		}
	}
	return [...blocks.values()];
}

const SONG_FIELD_ORDER = [
	...TAG_GROUPS.flatMap((group) => group.fields.map((field) => field.id)),
	"cover",
];

function songTagDetail(edit: FieldEdit): Detail {
	if (edit.field === "cover") {
		const now = textOf(edit.value) === null ? "none" : "picture";
		const trackId = edit.entry.song?.trackId ?? null;
		return { kind: "value", field: "Cover", change: { type: "cover", now, trackId } };
	}
	const field = labelOf(edit.field);
	const change = tagValueChange(edit.field, textOf(edit.previous), textOf(edit.value));
	if (change === null) {
		const onlySpaces = textOf(edit.previous) !== textOf(edit.value);
		return { kind: "note", field, text: onlySpaces ? "Only spaces changed" : PUT_BACK };
	}
	return { kind: "value", field, change };
}

function songTagDetails(edits: readonly FieldEdit[]): Detail[] {
	return edits
		.filter((edit) => edit.kind === "song_tags")
		.toSorted((a, b) => SONG_FIELD_ORDER.indexOf(a.field) - SONG_FIELD_ORDER.indexOf(b.field))
		.map(songTagDetail);
}

/** The values an analysis holds, in the order they are read, with how each is shown. */
const ANALYSIS_FIELDS: Readonly<Record<string, (edit: FieldEdit) => Detail>> = {
	bpm: (edit) => valueDetail("BPM", figureChange(edit, formatBpm)),
	key: (edit) =>
		valueDetail("Key", { type: "key", was: textOf(edit.previous), now: textOf(edit.value) }),
	grid_bpm: (edit) => valueDetail("Grid BPM", figureChange(edit, formatBpm)),
	first_beat: (edit) => valueDetail("First beat", figureChange(edit, stamp)),
	bar_offset: (edit) => valueDetail("Bar start", figureChange(edit, String)),
	duration: (edit) => valueDetail("Length", figureChange(edit, clock)),
	version: (edit) => valueDetail("Analysis", figureChange(edit, String)),
};

/** The flags that say a value was set by hand, and the fields they are about, the first first. */
const HAND_FLAGS = [
	{ flags: ["bpm_hand", "bpm_edited"], about: ["bpm"], name: "BPM" },
	{ flags: ["key_hand", "key_edited"], about: ["key"], name: "Key" },
	{
		flags: ["grid_hand", "grid_edited"],
		about: ["first_beat", "grid_bpm", "bar_offset"],
		name: "Beat grid",
	},
] as const;

const ANALYSIS_KNOWN: ReadonlySet<string> = new Set([
	...Object.keys(ANALYSIS_FIELDS),
	...HAND_FLAGS.flatMap(({ flags }) => [...flags]),
]);

/** Says how a value was set: beside the value if it changed too, else in a line of its own. */
function noteHand(
	details: Map<string, Detail>,
	{ flags, about, name }: (typeof HAND_FLAGS)[number],
	edits: readonly FieldEdit[],
): void {
	const turned = edits.filter((edit) => flags.some((flag) => flag === edit.field));
	if (turned.length === 0) {
		return;
	}
	const byHand = turned.some((edit) => edit.value === true);
	for (const field of about) {
		const detail = details.get(field);
		if (detail?.kind === "value") {
			details.set(field, { ...detail, setBy: byHand ? "hand" : "analysis" });
			return;
		}
	}
	details.set(name, {
		kind: "note",
		field: name,
		text: byHand ? "Set by hand" : "As analyzed",
	});
}

function analysisDetails(edits: readonly FieldEdit[]): Detail[] {
	const own = edits.filter((edit) => edit.kind === "analysis");
	const details = new Map<string, Detail>();
	for (const [field, detail] of Object.entries(ANALYSIS_FIELDS)) {
		const edit = own.find((candidate) => candidate.field === field);
		if (edit !== undefined) {
			details.set(field, detail(edit));
		}
	}
	for (const flag of HAND_FLAGS) {
		noteHand(details, flag, own);
	}
	const others = own.filter((edit) => !ANALYSIS_KNOWN.has(edit.field));
	return [...details.values(), ...others.map((edit) => valueDetail(edit.field, textChange(edit)))];
}

/** The cues in a pad's stored value, or in the list of memory cues. */
function cuesIn(value: unknown, slot: number | null): Cue[] {
	const list: unknown[] = Array.isArray(value) ? value : [value];
	return list.flatMap((raw): Cue[] => {
		if (typeof raw !== "object" || raw === null) {
			return [];
		}
		const { start, name, color, main } = raw as Record<string, unknown>;
		return typeof start === "number"
			? [
					{
						slot,
						start,
						name: typeof name === "string" ? name : "",
						color: typeof color === "string" ? color : "",
						main: main === true,
					},
				]
			: [];
	});
}

/** The pad a cue field is, or null for the memory cues. */
function padOf(field: string): number | null {
	const pad = Number(field.replace("pad_", ""));
	return Number.isInteger(pad) && pad < PAD_LETTERS.length ? pad : null;
}

function cueDetails(edits: readonly FieldEdit[]): Detail[] {
	const own = edits.filter((edit) => edit.kind === "cues");
	if (own.length === 0) {
		return [];
	}
	const side = (key: "previous" | "value") =>
		own.flatMap((edit) => cuesIn(edit[key], padOf(edit.field)));
	return [valueDetail("Cues", { type: "cues", was: side("previous"), now: side("value") })];
}

/** The tags or playlists a song was put in and taken out of, where that is said under the song. */
function membershipDetails(edits: readonly FieldEdit[]): Detail[] {
	return (["track_tag", "playlist_track"] as const).flatMap((kind): Detail[] => {
		const own = edits.filter((edit) => edit.kind === kind);
		if (own.length === 0) {
			return [];
		}
		const moved = own.filter((edit) => !isPutBack(edit));
		if (moved.length === 0) {
			return [{ kind: "note", field: kind === "track_tag" ? "Tags" : "Playlists", text: PUT_BACK }];
		}
		const names = (on: boolean) =>
			moved
				.filter((edit) => (edit.value === true) === on)
				.map(({ entry }) => entry.itemName || null);
		const sides = { was: names(false), now: names(true) };
		return [
			kind === "track_tag"
				? { kind: "value", field: "Tags", change: { type: "tags", ...sides } }
				: { kind: "value", field: "Playlists", change: { type: "playlists", ...sides } },
		];
	});
}

const pathPieces = (value: unknown): string[] | null =>
	typeof value === "string" ? value.split(/[\\/]/).filter((piece) => piece !== "") : null;

/** A file moved, renamed or both, as the folder and the name that changed. */
function pathDetails(edit: FieldEdit): Detail[] {
	const was = pathPieces(edit.previous);
	const now = pathPieces(edit.value);
	const folder: ValueChange = {
		type: "folder",
		was: was?.slice(0, -1) ?? null,
		now: now?.slice(0, -1) ?? null,
	};
	const name: ValueChange = {
		type: "fileName",
		was: was?.at(-1) ?? null,
		now: now?.at(-1) ?? null,
	};
	const details: Detail[] = [
		...(isUnchanged(folder) ? [] : [{ kind: "value", field: "Folder", change: folder } as const]),
		// Where a file is known from the first time, its name is the song's own.
		...(was === null || isUnchanged(name)
			? []
			: [{ kind: "value", field: "File name", change: name } as const]),
	];
	return details.length > 0 ? details : [{ kind: "note", field: "Folder", text: PUT_BACK }];
}

/** What is known of a file besides where it is, with how each is shown. */
const FILE_FIGURES: Readonly<Record<string, readonly [label: string, (value: number) => string]>> =
	{
		size: ["File size", formatBytes],
		duration_ms: ["Length", (ms) => clock(ms / 1000)],
		bitrate: ["Bit rate", (value) => value.toLocaleString()],
		sample_rate: ["Sample rate", (value) => value.toLocaleString()],
	};

/** A song that came into the library or left it. */
function presenceDetail(edit: FieldEdit): Detail {
	if (isPutBack(edit)) {
		return { kind: "note", field: "File", text: PUT_BACK };
	}
	return edit.value === false
		? { kind: "item", op: "remove", words: "Removed from the library" }
		: { kind: "item", op: "add", words: "Added to the library" };
}

function fileDetails(edits: readonly FieldEdit[]): Detail[] {
	const own = edits.filter((edit) => edit.kind === "file");
	const present = own.find((edit) => edit.field === "present");
	return own.flatMap((edit): Detail[] => {
		if (edit === present) {
			return [presenceDetail(edit)];
		}
		if (edit.field === "path") {
			return pathDetails(edit);
		}
		// A song new to the library has every figure for the first time: that it is new says it.
		if (present?.value === true && edit.previous === null) {
			return [];
		}
		const [label, words] = FILE_FIGURES[edit.field] ?? [edit.field, String];
		return [valueDetail(label, figureChange(edit, words))];
	});
}

const SONG_KINDS: ReadonlySet<string> = new Set([
	"song_tags",
	"analysis",
	"cues",
	"track_tag",
	"playlist_track",
	"file",
]);

/** A kind of edit this build does not know, by the names the log gives it. */
const unknownDetail = (edit: FieldEdit) =>
	valueDetail(`${edit.kind} ${edit.field}`, textChange(edit));

function songDetails(edits: readonly FieldEdit[]): Detail[] {
	return [
		...fileDetails(edits),
		...songTagDetails(edits),
		...analysisDetails(edits),
		...cueDetails(edits),
		...membershipDetails(edits),
		...edits.filter((edit) => !SONG_KINDS.has(edit.kind)).map(unknownDetail),
	];
}

/** A tag's icon (`labels::TagIcon` as JSON) as its emoji, a symbol from an older build too. */
function iconText(value: unknown): string | null {
	const icon = tagIconSchema.safeParse(value);
	return icon.success ? icon.data.emoji : textOf(value);
}

/** How a smart playlist is named (`smart_name::Naming` as JSON), in words. */
function namingText(value: unknown): string | null {
	const naming = namingSchema.safeParse(value);
	if (!naming.success) {
		return textOf(value);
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

const note = (field: string, text: string): Detail => ({ kind: "note", field, text });

function folderText({ previous, value }: FieldEdit): string {
	if (value === null) {
		return "Taken out";
	}
	return previous === null ? "Put in one" : "Put in another";
}

/** What an edit did to a tag, playlist, smart playlist or folder. */
function itemDetail(kind: NamedItemKind, edit: FieldEdit): Detail {
	switch (edit.field) {
		case "name":
			return edit.previous === null
				? { kind: "item", op: "add", words: NEW_ITEM[kind] }
				: valueDetail("Name", textChange(edit));
		case "_delete":
			return edit.value === false
				? { kind: "item", op: "add", words: "Restored" }
				: { kind: "item", op: "remove", words: "Deleted" };
		// Items are kept by ids, so these say what was done and not which one it was.
		case "_merge":
			return { kind: "item", op: "change", words: "Merged into another" };
		case "folder":
		case "parent":
			return note("Folder", folderText(edit));
		case "rules":
			return note("Rules", "Changed");
		case "pos":
			return note("Order", "Changed");
		case "group_by":
			return note("Group by", "Changed");
		case "one_of":
			return note("Subtags", edit.value === true ? "One per song" : "Several per song");
		case "icon":
			return valueDetail("Icon", textChange(edit, iconText));
		case "export_name":
			return valueDetail("Export name", textChange(edit));
		case "naming":
			return valueDetail("Naming", textChange(edit, namingText));
		default:
			return valueDetail(edit.field, textChange(edit));
	}
}

/** Values put in and taken out of the metadata lists: two lines, as neither replaces the other. */
function metadataDetails(edits: readonly FieldEdit[]): Detail[] {
	const byField = new Map<string, { added: string[]; removed: string[] }>();
	for (const edit of edits) {
		if (edit.field !== "present" || isPutBack(edit)) {
			continue;
		}
		const [field = "", ...rest] = edit.item.split("/");
		const lists = byField.get(field) ?? { added: [], removed: [] };
		(edit.value === false ? lists.removed : lists.added).push(rest.join("/") || field);
		byField.set(field, lists);
	}
	if (byField.size === 0 && edits.some((edit) => edit.field === "present")) {
		return [{ kind: "note", field: "Values", text: PUT_BACK }];
	}
	return [...byField].flatMap(([id, { added, removed }]): Detail[] => {
		const field = labelOf(id);
		const line = (was: string[], now: string[]): Detail[] =>
			was.length + now.length === 0
				? []
				: [{ kind: "value", field, change: { type: "names", was, now } }];
		return [...line([], added), ...line(removed, [])];
	});
}

function settingDetail(edit: FieldEdit): Detail {
	const { setting } = edit.entry;
	if (setting === null) {
		return valueDetail(edit.item, textChange(edit));
	}
	if (setting.from === null && setting.to === null) {
		return { kind: "item", op: setting.tone, words: setting.label };
	}
	const was = edit.first.setting?.from ?? null;
	return valueDetail(setting.label, { type: "text", was, now: setting.to });
}

/** The songs put in, taken out of and moved within a tag or playlist, one count for each. */
function heldDetail(members: readonly FieldEdit[]): Detail[] {
	if (members.length === 0) {
		return [];
	}
	const moved = members.filter((edit) => edit.field !== "present" || !isPutBack(edit));
	if (moved.length === 0) {
		return [{ kind: "note", field: "Songs", text: PUT_BACK }];
	}
	const songs = new Map<Op, SongLike[]>();
	for (const edit of moved) {
		const op: Op = edit.field === "pos" ? "move" : edit.value === true ? "add" : "remove";
		songs.set(op, [...(songs.get(op) ?? []), songOf(edit.entry)]);
	}
	const counts = (["add", "remove", "move"] as const).flatMap((op): HeldCount[] => {
		const list = songs.get(op) ?? [];
		return list.length === 0
			? []
			: [{ op, n: list.length, songs: list, ...(op === "move" ? { after: "in it" } : {}) }];
	});
	return [{ kind: "held", of: "Songs", counts }];
}

function detailsOf({ subject, edits, members }: Block): Detail[] {
	if (subject.kind !== "item") {
		return songDetails(edits);
	}
	const own = () => {
		switch (subject.itemKind) {
			case "tag":
			case "playlist":
			case "smart_playlist":
			case "smart_folder": {
				const { itemKind } = subject;
				const details = edits.map((edit) => itemDetail(itemKind, edit));
				// Its making or deletion leads, whatever was edited after it.
				return details.toSorted((a, b) => Number(b.kind === "item") - Number(a.kind === "item"));
			}
			case "metadata":
				return metadataDetails(edits);
			case "library_setting":
				return edits.map(settingDetail);
			default:
				return edits.map((edit) => valueDetail(edit.field, textChange(edit)));
		}
	};
	return [...own(), ...heldDetail(members)];
}

/** One moment's edits (newest first) as rows, a subject to each, in the order they come up. */
export function editRows(entries: readonly EditHistoryEntry[]): ChangeRow[] {
	return gatherAlike(
		blocksOf(entries).map((block) => {
			const details = detailsOf(block);
			return { key: block.key, op: rowOp(details), subject: block.subject, details };
		}),
	);
}

/** Edits a device made in one sitting, or that one sync brought in. */
interface Sitting {
	key: string;
	/** The sync that brought them in; null for edits made here. */
	batch: number | null;
	devices: [HistoryDevice, ...HistoryDevice[]];
	/** Newest first. */
	entries: EditHistoryEntry[];
}

/** Edits further apart than this were made in another sitting. */
export const SITTING_GAP_SECONDS = 10 * 60;

const localDay = (at: number) => new Date(at * 1000).toDateString();

function sameSitting(last: EditHistoryEntry, entry: EditHistoryEntry): boolean {
	return (
		Math.abs(last.at - entry.at) < SITTING_GAP_SECONDS && localDay(last.at) === localDay(entry.at)
	);
}

/**
 * Gathers edits (newest first) into sittings. A sync can come in while someone is editing, so a
 * device's sitting goes on past edits of others.
 */
function sittingsOf(entries: readonly EditHistoryEntry[]): Sitting[] {
	const open = new Map<string, Sitting>();
	const sittings: Sitting[] = [];
	for (const entry of entries) {
		const key = entry.batch === null ? `device/${entry.device.id}` : `sync/${entry.batch}`;
		const sitting = open.get(key);
		const last = sitting?.entries.at(-1);
		if (sitting && last && (entry.batch !== null || sameSitting(last, entry))) {
			sitting.entries.push(entry);
			if (!sitting.devices.some(({ id }) => id === entry.device.id)) {
				sitting.devices.push(entry.device);
			}
		} else {
			const next: Sitting = {
				key: `${key}/${entry.n}`,
				batch: entry.batch,
				devices: [entry.device],
				entries: [entry],
			};
			open.set(key, next);
			sittings.push(next);
		}
	}
	return sittings;
}

/** A moment of the edit history: its edits, and the sync that brought them in, which can be undone. */
export interface EditMoment extends Moment {
	batch: number | null;
}

function placeOf([first, ...others]: Sitting["devices"]): Place {
	const nameOf = ({ name, here }: HistoryDevice): DeviceName => ({ name, here });
	return { kind: "devices", devices: [nameOf(first), ...others.map(nameOf)] };
}

/** The edit history (newest first) as the moments it was made in, the latest first. */
export function editMoments(entries: readonly EditHistoryEntry[]): EditMoment[] {
	return sittingsOf(entries)
		.map(({ key, batch, devices, entries: own }): EditMoment => {
			const rows = editRows(own);
			const place = placeOf(devices);
			return {
				key,
				batch,
				at: Math.max(...own.map((entry) => entry.at)),
				route:
					batch === null
						? { kind: "at", place }
						: { kind: "between", from: place, to: { kind: "here" }, direction: "out" },
				counts: countChanges(rows),
				rows,
			};
		})
		.sort((a, b) => b.at - a.at);
}
