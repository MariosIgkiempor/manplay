import type { ItemKind } from "#/lib/api.ts";
import type { CopyMarker } from "#/lib/duplicates.ts";
import type { DeviceName } from "#/lib/format.ts";
import { type Op, type OpCount, sumOps } from "#/lib/ops.ts";
import type { SongLike } from "#/lib/song-facts.ts";
import { changesIn, type FolderPath, type TagPath, type ValueChange } from "#/lib/value-change.ts";

/**
 * What happened to the library, or will, in the one shape every page draws: moments (a sync, a
 * sitting of edits, a run of files), each a list of rows, each row a song, an item or a file with
 * what changed about it. Made for showing only; nothing here is stored.
 */

/** Things other than songs and files a row can be about. */
export type RowItemKind =
	| ItemKind
	| "smart_folder"
	| "metadata"
	| "library_setting"
	| "ignored_paths"
	| "analysis"
	| "cues"
	| "song_tags"
	| "covers"
	| "songs_added"
	| "files"
	| "other";

/** A row's item kinds that are made and deleted by name. */
export type NamedItemKind = Extract<
	RowItemKind,
	"tag" | "playlist" | "smart_playlist" | "smart_folder"
>;

/** What an item just made is called, in its row. */
export const NEW_ITEM: Record<NamedItemKind, string> = {
	tag: "New tag",
	playlist: "New playlist",
	smart_playlist: "New smart playlist",
	smart_folder: "New folder",
};

/** How many songs, or other things a row holds, one op was done to; the songs where they are known. */
export interface HeldCount extends OpCount {
	songs: readonly SongLike[];
	/** Words after the count: "in it" for songs moved within their playlist. */
	after?: string;
}

/** How a figure came to be what it is, after it. */
export type SetBy = "hand" | "analysis";

/** One thing that changed about a row's subject. */
export type Detail =
	| { kind: "value"; field: string; change: ValueChange; setBy?: SetBy }
	/** The songs of a tag or playlist; `of` names what is counted when it is not songs. */
	| { kind: "held"; of: string; counts: readonly HeldCount[] }
	/** The subject itself made, deleted, brought back or merged (`into`, null when it has no name). */
	| { kind: "item"; op: Op; words: string; into?: TagPath }
	/** A change whose values are not known or not worth reading. */
	| { kind: "note"; field: string; text: string }
	/** Where a file is, and one that went somewhere else: no field is named, the path says it. */
	| { kind: "folder"; path: FolderPath }
	| { kind: "moved"; change: Extract<ValueChange, { type: "folder" | "fileName" }> };

/** What a row is about. */
export type Subject =
	| { kind: "song"; song: SongLike }
	/** `name` is null for something deleted that has no name any more. */
	| { kind: "item"; itemKind: RowItemKind; name: string | null }
	/** `marker` is the part of its name that gives it away as a copy: "song (1).mp3". */
	| { kind: "file"; path: FolderPath; marker?: CopyMarker | null }
	| { kind: "album"; title: string; artist: string }
	/** Several subjects of one kind that changed in exactly the same way. */
	| { kind: "alike"; rows: readonly ChangeRow[] };

export interface ChangeRow {
	key: string;
	op: Op;
	subject: Subject;
	details: readonly Detail[];
	/** How big its file is, in bytes. */
	size?: number;
}

/** Where a change was made, or where files are. */
export type Place =
	| { kind: "devices"; devices: readonly [DeviceName, ...DeviceName[]] }
	/** This device, where its name says nothing more. */
	| { kind: "here" }
	/** `full` says where it is, for a name that does not. */
	| { kind: "server" | "drive" | "folder" | "app"; name: string; full?: string };

/** Which way things went between two places. */
export type Direction = "out" | "in" | "both";

/** Where a moment's changes came from and went to, or the one place they were made in. */
export type Route =
	| { kind: "at"; place: Place }
	| { kind: "between"; from: Place; to: Place; direction: Direction };

export interface Moment {
	key: string;
	/** Unix seconds. */
	at: number;
	route: Route;
	counts: readonly OpCount[];
	rows: readonly ChangeRow[];
}

function detailCounts(detail: Detail): readonly OpCount[] {
	switch (detail.kind) {
		case "value":
			return changesIn(detail.change);
		case "held":
			return detail.counts;
		case "item":
			return [{ op: detail.op, n: 1 }];
		case "note":
			return [{ op: "change", n: 1 }];
		case "moved":
			return [{ op: "move", n: 1 }];
		case "folder":
			return [];
	}
}

function rowChanges(row: ChangeRow): readonly OpCount[] {
	return row.subject.kind === "alike"
		? row.subject.rows.flatMap(rowChanges)
		: row.details.flatMap(detailCounts);
}

/** How many changes the rows hold, by op: every value, song and item counts as one. */
export function countChanges(rows: readonly ChangeRow[]): OpCount[] {
	return sumOps(rows.flatMap(rowChanges));
}

/** A row's own mark: what was done to its subject, not to a value of it. */
export function rowOp(details: readonly Detail[]): Op {
	const itself = details.find((detail) => detail.kind === "item");
	if (itself !== undefined) {
		return itself.op;
	}
	const moves = (detail: Detail) =>
		detail.kind === "value" &&
		(detail.change.type === "folder" || detail.change.type === "fileName");
	return details.length > 0 && details.every(moves) ? "move" : "change";
}

/** This many subjects with the same changes become one row. */
const ALIKE = 3;

/** Details that subjects can share: a cover is each one's own picture, so it goes without it. */
function sharedDetails(details: readonly Detail[]): Detail[] {
	return details.map((detail) =>
		detail.kind === "value" && detail.change.type === "cover"
			? { ...detail, change: { ...detail.change, trackId: null } }
			: detail,
	);
}

/** What two subjects must share to be one row: their kind, and every change. */
function likeness({ op, subject, details }: ChangeRow): string {
	const kind = subject.kind === "item" ? subject.itemKind : subject.kind;
	return JSON.stringify([kind, op, sharedDetails(details)]);
}

/** Gathers subjects that changed in exactly the same way into one row, where the first of them is. */
export function gatherAlike(rows: readonly ChangeRow[]): ChangeRow[] {
	const alike = new Map<string, ChangeRow[]>();
	for (const row of rows) {
		const key = likeness(row);
		alike.set(key, [...(alike.get(key) ?? []), row]);
	}
	return [...alike.values()].flatMap((same) => {
		const [first] = same;
		return first === undefined || same.length < ALIKE
			? same
			: {
					key: `alike/${first.key}`,
					op: first.op,
					subject: { kind: "alike", rows: same },
					details: sharedDetails(first.details),
				};
	});
}
