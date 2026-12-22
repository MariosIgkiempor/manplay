import type {
	ExportList,
	ExportOrigin,
	ExportSelection,
	LibraryOrigin,
	PlaylistChange,
	SongRef,
	Tag,
	UsbDiff,
} from "#/lib/api.ts";
import { foldText } from "#/lib/compare-text.ts";
import {
	exportTagReach,
	selectionIncludes,
	tagPlaylistName,
	toggleSelection,
	withExportTags,
} from "#/lib/export-selection.ts";
import { setTagTree, type TagCheck, tagCheck } from "#/lib/rekordbox-selection.ts";
import { computedRowKey } from "#/lib/smart-rows.ts";
import { buildTagTree, flattenTagTree, type TagNode, type TagReach } from "#/lib/tag-tree.ts";

/** Tells one row of an export's list from another, also in the page's address. */
export type RowKey = string;
/** A tag's full name in lower case, as rows and folded tags are kept. */
type TagKey = string;

/** The row of the songs an export deletes from the drive. */
export const DELETED_KEY: RowKey = "deleted";

export function rowKeyOf(origin: ExportOrigin): RowKey {
	switch (origin.kind) {
		case "tag":
			return `tag:${origin.name.toLowerCase()}`;
		case "computed":
			return computedRowKey(origin.key);
		case "playlist":
		case "smart":
		case "drive":
			return `${origin.kind}:${origin.id}`;
	}
}

/** What an export does to one row's playlist on the drive. */
export type RowEffect =
	| { kind: "new" }
	| { kind: "changed"; added: number; takenOut: number }
	/** Out of the drive's top level, into its folders. */
	| { kind: "moved" }
	| { kind: "upToDate" }
	/** Another chosen one has its name, and is written instead. */
	| { kind: "notWritten" }
	| { kind: "stays" }
	| { kind: "removed" }
	| { kind: "deleted" };

interface AnyRow {
	key: RowKey;
	/** The folders it is in, on the drive or as it is exported, the outermost first. */
	folders: readonly string[];
	label: string;
	songs: number;
	/** What a chosen one copies; the size of all its songs for any other. */
	bytes: number;
}

/** A playlist, smart playlist or tag that can be ticked. */
export interface LibraryRow extends AnyRow {
	origin: LibraryOrigin;
	/** Tags only: how deep under their parents. */
	depth: number;
	/** The box: half ticked for a tag with only some of what is under it. */
	check: TagCheck;
	/** It is exported itself. */
	chosen: boolean;
	/** Whether its subtags show; null for a row with none to show. */
	open: boolean | null;
	/** Whether a chosen tag brings its subtags' songs; null where there is nothing to choose. */
	reach: TagReach | null;
	/** Another chosen row is exported under the same name. */
	clashes: LibraryOrigin["kind"] | null;
	/** Null for one not chosen, and until it is worked out. */
	effect: RowEffect | null;
	/** Ticks the tag and everything below it; tags only. */
	node: TagNode | null;
}

/** A playlist only the drive has, or the songs deleted from it. */
export interface DriveRow extends AnyRow {
	effect: RowEffect;
}

/** A row's name with the folders it is in, in one line. */
export const rowPath = ({ folders, label }: Pick<AnyRow, "folders" | "label">) =>
	[...folders, label].join(" › ");

export type LibraryGroupKey = "playlists" | "smart" | "tags";

export interface LibraryGroup {
	key: LibraryGroupKey;
	title: string;
	rows: readonly LibraryRow[];
}

export interface ExportGroups {
	library: readonly LibraryGroup[];
	drive: readonly DriveRow[];
}

/** What can be exported, as the library lists it. */
export interface ExportSources {
	playlists: readonly { id: number; name: string }[];
	smart: readonly { id: number; name: string }[];
	tags: readonly Tag[];
	/** As an export takes them, in its order; one with no songs is not in it. */
	lists: readonly ExportList[];
}

/** An effect in the diff, as a row shows it. */
function effectOf(change: PlaylistChange): RowEffect {
	switch (change.change) {
		case "added":
			return { kind: "new" };
		case "updated":
			return {
				kind: "changed",
				added: change.songs.filter((song) => song.fate !== "kept").length,
				takenOut: change.takenOut.length,
			};
		case "moved":
			return { kind: "moved" };
		case "unchanged":
			return { kind: "upToDate" };
		case "overwritten":
			return { kind: "notWritten" };
		case "kept":
			return { kind: "stays" };
		case "removed":
			return { kind: "removed" };
	}
}

/** The tags above the chosen ones, so what a drive's choice holds is in view from the start. */
export function parentsOfChosen(tags: readonly Tag[], chosen: readonly string[]): Set<TagKey> {
	const open = new Set<TagKey>();
	const walk = (node: TagNode) => {
		if (tagCheck(chosen, node) === "some") {
			open.add(node.name.toLowerCase());
			node.children.forEach(walk);
		}
	};
	buildTagTree(tags).forEach(walk);
	return open;
}

interface TagPlace {
	node: TagNode;
	depth: number;
	label: string;
	open: boolean | null;
}

/** The tags as their tree shows them, under what is open. */
function treePlaces(tags: readonly Tag[], open: ReadonlySet<TagKey>): TagPlace[] {
	const places: TagPlace[] = [];
	const walk = (nodes: readonly TagNode[], depth: number) => {
		for (const node of nodes) {
			const isOpen = open.has(node.name.toLowerCase());
			const folds = node.children.length > 0;
			places.push({ node, depth, label: node.label, open: folds ? isOpen : null });
			if (isOpen) {
				walk(node.children, depth + 1);
			}
		}
	};
	walk(buildTagTree(tags), 0);
	return places;
}

/** The tags a search finds, by full name, so one deep in the tree is never hidden. */
const foundPlaces = (tags: readonly Tag[], needle: string): TagPlace[] =>
	flattenTagTree(tags)
		.filter(({ node }) => foldText(node.name).includes(needle))
		.map(({ node }) => ({ node, depth: 0, label: tagPlaylistName(node.name), open: null }));

/** Tells one place on the drive from another: a name, in its folders. */
const placeKey = ({ folders, name }: Pick<ExportList, "folders" | "name">) =>
	JSON.stringify([...folders, name]);

/** The chosen rows' places on the drive, each with what is exported there. */
function chosenPlaces(lists: readonly ExportList[], selection: ExportSelection) {
	const places = new Map<string, LibraryOrigin[]>();
	for (const list of lists) {
		const { origin } = list;
		if (origin.kind !== "drive" && isChosen(selection, origin)) {
			const place = placeKey(list);
			places.set(place, [...(places.get(place) ?? []), origin]);
		}
	}
	return places;
}

const checkOf = (selection: ExportSelection, node: TagNode | null, chosen: boolean): TagCheck =>
	node ? tagCheck(selection.tags, node) : chosen ? "on" : "off";

/** Only a chosen tag with subtags has a choice of what its playlist takes in. */
const reachOf = (selection: ExportSelection, node: TagNode | null, chosen: boolean) =>
	chosen && node !== null && node.children.length > 0 ? exportTagReach(selection, node.name) : null;

/** What else is exported under the name of the row at `key`. */
const clashOf = (named: readonly LibraryOrigin[] | undefined, key: RowKey) =>
	named?.find((other) => rowKeyOf(other) !== key)?.kind ?? null;

/** Tags are chosen by name whatever its case, as the backend finds them. */
export function isChosen(selection: ExportSelection, origin: LibraryOrigin): boolean {
	return origin.kind === "tag"
		? selection.tags.some((tag) => tag.toLowerCase() === origin.name.toLowerCase())
		: selectionIncludes(selection, origin);
}

/**
 * The rows of an export's list: what the library has, then what only the drive has. `diff` is
 * what the export would do, null where nothing tells (the rekordbox file) or not yet.
 */
export function exportGroups({
	sources,
	selection,
	diff,
	openTags,
	query,
}: {
	sources: ExportSources;
	selection: ExportSelection;
	diff: UsbDiff | null;
	openTags: ReadonlySet<TagKey>;
	query: string;
}): ExportGroups {
	const needle = foldText(query.trim());
	const matches = (name: string) => foldText(name).includes(needle);
	const listed = new Map(sources.lists.map((list) => [rowKeyOf(list.origin), list]));
	const changes = new Map((diff?.playlists ?? []).map((p) => [rowKeyOf(p.origin), p]));
	const places = chosenPlaces(sources.lists, selection);

	const row = (
		origin: LibraryOrigin,
		label: string,
		place: Pick<LibraryRow, "depth" | "open" | "node"> = { depth: 0, open: null, node: null },
	): LibraryRow => {
		const key = rowKeyOf(origin);
		const list = listed.get(key);
		const chosen = isChosen(selection, origin);
		const change = chosen ? changes.get(key) : undefined;
		const { node } = place;
		return {
			key,
			origin,
			folders: list?.folders ?? [],
			label,
			...place,
			check: checkOf(selection, node, chosen),
			chosen,
			reach: reachOf(selection, node, chosen),
			clashes: clashOf(list ? places.get(placeKey(list)) : undefined, key),
			effect: change === undefined ? null : effectOf(change),
			songs: list?.songs ?? 0,
			bytes: change?.copyBytes ?? list?.bytes ?? 0,
		};
	};
	const smartNames = new Map(sources.smart.map(({ id, name }) => [id, name]));
	/** Where each is exported and under which name; the user's own are found by the name here too. */
	const smartRows = sources.lists.flatMap(({ origin, folders, name }) => {
		if (origin.kind !== "smart" && origin.kind !== "computed") {
			return [];
		}
		const names = [rowPath({ folders, label: name })];
		if (origin.kind === "smart") {
			const own = smartNames.get(origin.id);
			if (own === undefined) {
				return [];
			}
			names.push(own);
		}
		return names.some(matches) ? [row(origin, name)] : [];
	});

	const tags = sources.tags.filter((tag) => tag.trackCount > 0);
	const tagPlaces = needle === "" ? treePlaces(tags, openTags) : foundPlaces(tags, needle);

	const library: LibraryGroup[] = [
		{
			key: "playlists",
			title: "Playlists",
			rows: sources.playlists
				// A list with no songs is not exported, so there is nothing to choose.
				.filter((p) => listed.has(rowKeyOf({ kind: "playlist", id: p.id })) && matches(p.name))
				.map((p) => row({ kind: "playlist", id: p.id }, p.name)),
		},
		{
			key: "smart",
			title: "Smart playlists",
			rows: smartRows,
		},
		{
			key: "tags",
			title: "Tags",
			rows: tagPlaces.map(({ label, ...place }) =>
				row({ kind: "tag", name: place.node.name }, label, place),
			),
		},
	];
	return {
		library: library.filter((group) => group.rows.length > 0),
		drive: driveRows(diff, matches),
	};
}

function driveRows(diff: UsbDiff | null, matches: (name: string) => boolean): DriveRow[] {
	if (diff === null) {
		return [];
	}
	const rows = diff.playlists.flatMap((change): DriveRow[] =>
		change.origin.kind === "drive"
			? [
					{
						key: rowKeyOf(change.origin),
						label: change.name,
						folders: change.origin.folders,
						effect: effectOf(change),
						songs: change.songs.length,
						bytes: change.bytes,
					},
				]
			: [],
	);
	if (diff.delete.length > 0) {
		rows.push({
			key: DELETED_KEY,
			label: "Other songs",
			folders: [],
			effect: { kind: "deleted" },
			songs: diff.delete.length,
			bytes: diff.deleteBytes,
		});
	}
	return rows.filter((row) => matches(rowPath(row)));
}

/** How many rows there are to look through, whatever is searched or folded. */
export function rowCount(sources: ExportSources, diff: UsbDiff | null): number {
	const drive = diff?.playlists.filter((p) => p.origin.kind === "drive").length ?? 0;
	return sources.lists.length + drive;
}

/** The choice with a row ticked or not; a tag goes with everything below it. */
export function withRow(selection: ExportSelection, row: LibraryRow, on: boolean): ExportSelection {
	const { origin } = row;
	if (origin.kind === "tag") {
		return row.node === null
			? selection
			: withExportTags(selection, setTagTree(selection.tags, row.node, on));
	}
	return selectionIncludes(selection, origin) === on
		? selection
		: toggleSelection(selection, origin);
}

export function withRows(
	selection: ExportSelection,
	rows: readonly LibraryRow[],
	on: boolean,
): ExportSelection {
	return rows.reduce((chosen, row) => withRow(chosen, row, on), selection);
}

/** How many playlists the choice writes: the chosen ones that still exist and hold songs. */
export function chosenCount(lists: readonly ExportList[], selection: ExportSelection): number {
	return lists.filter(({ origin }) => origin.kind !== "drive" && isChosen(selection, origin))
		.length;
}

/** What an export does with a group of a row's songs; `all` where it says nothing about them. */
export type SongGroupKind = "copy" | "add" | "takeOut" | "delete" | "there" | "all";

export interface SongGroup {
	kind: SongGroupKind;
	songs: readonly SongRef[];
}

/** A song of the library, or a file on the drive. */
const songKey = (song: SongRef) => song.trackId ?? song.file;

/** The songs of the row at `key` by what the export does with them; null when the diff has no such row. */
export function songGroups(diff: UsbDiff, key: RowKey): SongGroup[] | null {
	if (key === DELETED_KEY) {
		return diff.delete.length === 0 ? null : [{ kind: "delete", songs: diff.delete }];
	}
	const change = diff.playlists.find((p) => rowKeyOf(p.origin) === key);
	if (change === undefined) {
		return null;
	}
	return groupsOf(change, diff).filter((group) => group.songs.length > 0);
}

function groupsOf(change: PlaylistChange, diff: UsbDiff): SongGroup[] {
	const withFate = (...fates: PlaylistChange["songs"][number]["fate"][]) =>
		change.songs.filter((song) => fates.includes(song.fate));
	switch (change.change) {
		case "added":
			return [
				{ kind: "copy", songs: withFate("copied") },
				{ kind: "there", songs: withFate("added", "kept") },
			];
		case "updated":
		case "moved":
		case "unchanged":
			return [
				{ kind: "copy", songs: withFate("copied") },
				{ kind: "add", songs: withFate("added") },
				{ kind: "takeOut", songs: change.takenOut },
				{ kind: "there", songs: withFate("kept") },
			];
		case "removed": {
			const deleted = new Set(diff.delete.map(songKey));
			return [
				{ kind: "delete", songs: change.songs.filter((song) => deleted.has(songKey(song))) },
				{ kind: "all", songs: change.songs.filter((song) => !deleted.has(songKey(song))) },
			];
		}
		case "overwritten":
		case "kept":
			return [{ kind: "all", songs: change.songs }];
	}
}
