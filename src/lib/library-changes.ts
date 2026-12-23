import type { LibraryChange, LibraryChangeBatch } from "#/lib/api.ts";
import { countOf } from "#/lib/format.ts";
import {
	type ChangeRow,
	countChanges,
	type Detail,
	type HeldCount,
	type Moment,
	type NamedItemKind,
	NEW_ITEM,
	type Place,
	type RowItemKind,
	rowOp,
} from "#/lib/moments.ts";
import type { Op } from "#/lib/ops.ts";

/** "1 song", "1,200 songs". */
export function songs(n: number): string {
	return countOf(n, "song");
}

/** The devices behind a change, by the names the library knows them by. */
export function devicesPlace(names: readonly string[]): Place {
	const [first = "Another device", ...others] = names;
	const named = (name: string) => ({ name, here: false });
	return { kind: "devices", devices: [named(first), ...others.map(named)] };
}

const count = (op: Op, n: number, after?: string): HeldCount[] =>
	n === 0 ? [] : [{ op, n, songs: [], ...(after === undefined ? {} : { after }) }];

const held = (of: string, counts: readonly HeldCount[]): Detail[] =>
	counts.length === 0 ? [] : [{ kind: "held", of, counts }];

/** What a kind of change to the songs' own data is about, and what its count counts. */
const DATA_ROWS: Record<
	Exclude<LibraryChange["kind"], NamedItemKind>,
	{ itemKind: RowItemKind; name: string; op: Op; of: string }
> = {
	analysis: { itemKind: "analysis", name: "BPM, key and grids", op: "change", of: "Songs" },
	cues: { itemKind: "cues", name: "Cues", op: "change", of: "Songs" },
	song_tags: { itemKind: "song_tags", name: "Song tags", op: "change", of: "Songs" },
	covers: { itemKind: "covers", name: "Covers", op: "change", of: "Songs" },
	songs_moved: { itemKind: "files", name: "Files", op: "move", of: "Songs" },
	songs_added: { itemKind: "songs_added", name: "New songs", op: "add", of: "Songs" },
	tag_custom: { itemKind: "metadata", name: "Metadata", op: "change", of: "Values" },
	ignored_paths: { itemKind: "ignored_paths", name: "Ignored files", op: "change", of: "Paths" },
	library_setting: {
		itemKind: "library_setting",
		name: "Library settings",
		op: "change",
		of: "Settings",
	},
};

/** A kind whose changes name the one item they are about. */
const isNamedKind = (kind: LibraryChange["kind"]): kind is NamedItemKind => !(kind in DATA_ROWS);

/** What happened to a tag, playlist, smart playlist or folder itself. */
function standingDetail(change: LibraryChange, kind: NamedItemKind): Detail[] {
	if (change.mergedInto !== null) {
		return [{ kind: "item", op: "change", words: "Merged", into: change.mergedInto }];
	}
	switch (change.standing) {
		case "created":
			return [{ kind: "item", op: "add", words: NEW_ITEM[kind] }];
		case "restored":
			return [{ kind: "item", op: "add", words: "Restored" }];
		case "deleted":
			return [{ kind: "item", op: "remove", words: "Deleted" }];
		case "existing":
			return [];
	}
}

function itemDetails(change: LibraryChange, kind: NamedItemKind): Detail[] {
	const flags: readonly [changed: boolean, field: string][] = [
		[change.rulesChanged, "Rules"],
		[change.iconChanged, "Icon"],
		[change.oneOfChanged, "Subtags"],
		[change.exportNameChanged, "Export name"],
		[change.namingChanged, "Naming"],
		[change.moved, "Folder"],
		[change.groupByChanged, "Group by"],
	];
	const { renamedFrom: was, name: now } = change;
	return [
		...standingDetail(change, kind),
		...(was === null
			? []
			: [{ kind: "value", field: "Name", change: { type: "text", was, now } } as const]),
		// The sync says that these changed and not from what: every edit of it does.
		...flags
			.filter(([changed]) => changed)
			.map(([, field]): Detail => ({ kind: "note", field, text: "Changed" })),
		...held("Songs", [
			...count("add", change.songsAdded),
			...count("remove", change.songsRemoved),
			...count("move", change.songsMoved, "in it"),
		]),
	];
}

function changeRow(change: LibraryChange): ChangeRow {
	const { kind } = change;
	const key = `${kind}/${change.name}`;
	if (isNamedKind(kind)) {
		const details = itemDetails(change, kind);
		const subject = { kind: "item", itemKind: kind, name: change.name || null } as const;
		return { key, op: rowOp(details), subject, details };
	}
	const { itemKind, name, op, of } = DATA_ROWS[kind];
	return {
		key,
		op,
		subject: { kind: "item", itemKind, name },
		details: held(of, count(op, change.count)),
	};
}

/** The settings a sync changed, as one row that names each. */
function settingsRow(changes: readonly LibraryChange[]): ChangeRow[] {
	const { itemKind, name, op } = DATA_ROWS.library_setting;
	return changes.length === 0
		? []
		: [
				{
					key: "library_setting",
					op,
					subject: { kind: "item", itemKind, name },
					details: changes.map(
						(change): Detail => ({
							kind: "note",
							field: change.name || "Setting",
							text: "Changed",
						}),
					),
				},
			];
}

/** What one sync brought in from other devices, a row for each thing it changed. */
export function batchMoment({ id, at, by, changes }: LibraryChangeBatch): Moment {
	const isSetting = (change: LibraryChange) => change.kind === "library_setting";
	const rows = [
		...changes.filter((change) => !isSetting(change)).map(changeRow),
		...settingsRow(changes.filter(isSetting)),
	];
	return {
		key: `${id}`,
		at,
		route: { kind: "between", from: devicesPlace(by), to: { kind: "here" }, direction: "out" },
		counts: countChanges(rows),
		rows,
	};
}
