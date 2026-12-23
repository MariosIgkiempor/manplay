import { describe, expect, it } from "vitest";
import type { SyncAction } from "#/lib/api.ts";
import type { IncomingAction, ThereChoice, ThereFile } from "#/lib/sync-choices.ts";
import {
	type AlbumInfo,
	albumFromPath,
	buildTree,
	itemsUnder,
	opOf,
	type ReviewItem,
	type SendAction,
	type TreeFolder,
	type TreeRow,
	tickable,
	treeRows,
} from "#/lib/sync-review-model.ts";

let nextId = 1;
const action = (kind: SyncAction["kind"], rel: string, extra: Partial<SyncAction> = {}) =>
	({
		id: nextId++,
		targetId: 1,
		kind,
		rel: rel.split("/"),
		from: null,
		size: 10,
		remoteSize: null,
		note: null,
		optional: false,
		tags: null,
		localSize: null,
		merge: null,
		trackId: null,
		duplicateOf: null,
		place: null,
		handling: null,
		...extra,
	}) as SyncAction;

const send = (
	kind: SendAction["kind"],
	rel: string,
	extra: Partial<SyncAction> = {},
): ReviewItem => ({
	side: "send",
	action: action(kind, rel, extra) as SendAction,
});
const bring = (kind: IncomingAction["kind"], rel: string): ReviewItem => ({
	side: "bring",
	action: action(kind, rel) as IncomingAction,
});
const there = (
	rel: string,
	can: { pull?: boolean; remove?: boolean; duplicateOf?: number; trackId?: number } = {},
): ReviewItem => {
	const parts = rel.split("/");
	const file: ThereFile = {
		key: rel,
		rel: parts,
		size: 10,
		pull: can.pull ? { rel: parts, size: 10 } : null,
		remove: can.remove
			? (action("delete", rel, {
					duplicateOf: can.duplicateOf ?? null,
					trackId: can.trackId ?? null,
				}) as ThereFile["remove"])
			: null,
		note: null,
		suggested: "leave",
	};
	return { side: "there", file };
};

describe("albumFromPath", () => {
	it.each<{ rel: string; expected: AlbumInfo }>([
		{ rel: "Bicep/Isles/03 Atlas.flac", expected: { artist: "Bicep", album: "Isles" } },
		{ rel: "Music/Bicep/Isles/03 Atlas.flac", expected: { artist: "Bicep", album: "Isles" } },
		{ rel: "Isles/03 Atlas.flac", expected: { artist: "", album: "Isles" } },
		{ rel: "03 Atlas.flac", expected: { artist: "", album: "" } },
	])("$rel", ({ rel, expected }) => {
		expect(albumFromPath(rel.split("/"))).toEqual(expected);
	});
});

/** The tree as `path [files under it] unchanged: entries`, one line per folder. */
function outline(f: TreeFolder): string[] {
	const entries = f.entries.map((e) => `${e.ghost ? "ghost:" : ""}${e.item.side}`).join(",");
	return [
		`${f.path || "/"} [${itemsUnder(f).length}] ${f.unchanged}: ${entries}`,
		...f.folders.flatMap(outline),
	];
}

describe("buildTree", () => {
	const folders = [
		{ rel: ["A"], files: 0 },
		{ rel: ["A", "One"], files: 4 },
		{ rel: ["Unsorted"], files: 1 },
		{ rel: ["Quiet"], files: 7 },
	];
	const items = [
		send("upload", "A/One/new.flac"),
		send("replace", "A/One/old.flac"),
		send("move", "A/One/moved.flac", { from: ["Unsorted", "moved.flac"] }),
		there("A/One/extra.flac", { pull: true }),
	];
	it.each<{ name: string; showUnchanged: boolean; expected: string[] }>([
		{
			name: "only folders with changes show, with what is under them and a ghost where a file moved from",
			showUnchanged: false,
			expected: [
				"/ [4] 0: ",
				"A [4] 0: ",
				"A/One [4] 2: there,send,send,send",
				"Unsorted [0] 0: ghost:send",
			],
		},
		{
			name: "show unchanged adds the folders the sync leaves alone",
			showUnchanged: true,
			expected: [
				"/ [4] 0: ",
				"A [4] 0: ",
				"A/One [4] 2: there,send,send,send",
				"Quiet [0] 7: ",
				"Unsorted [0] 0: ghost:send",
			],
		},
	])("$name", ({ showUnchanged, expected }) => {
		expect(outline(buildTree(items, folders, showUnchanged))).toEqual(expected);
	});
});

describe("opOf", () => {
	it.each<{ name: string; item: ReviewItem; choice: ThereChoice; expected: string }>([
		{
			name: "a new file goes up",
			item: send("upload", "a.flac"),
			choice: "leave",
			expected: "upload",
		},
		{
			name: "a newer file replaces",
			item: send("replace", "a.flac"),
			choice: "leave",
			expected: "replace",
		},
		{
			name: "an edit there comes down",
			item: bring("update", "a.flac"),
			choice: "leave",
			expected: "download",
		},
		{
			name: "a conflict waits",
			item: bring("conflict", "a.flac"),
			choice: "leave",
			expected: "wait",
		},
		{
			name: "a file only there copied here",
			item: there("a.flac", { pull: true }),
			choice: "pull",
			expected: "download",
		},
		{
			name: "a file only there deleted",
			item: there("a.flac", { remove: true }),
			choice: "delete",
			expected: "remove",
		},
		{
			name: "a file only there left alone",
			item: there("a.flac"),
			choice: "leave",
			expected: "skip",
		},
	])("$name", ({ item, choice, expected }) => {
		expect(opOf(item, { there: () => choice, choiceOf: () => undefined })).toBe(expected);
	});
});

describe("treeRows", () => {
	const items = [
		send("upload", "A/One/new.flac"),
		send("upload", "A/top.flac"),
		send("upload", "B/b.flac"),
	];
	const folders = [{ rel: ["A"], files: 3 }];
	const describeRow = (r: TreeRow) =>
		r.type === "folder"
			? `${r.depth} dir ${r.folder.path}`
			: r.type === "entry"
				? `${r.depth} file ${r.entry.item.side === "send" ? r.entry.item.action.rel.join("/") : ""}`
				: `${r.depth} unchanged ${r.count}`;
	it.each<{ name: string; closed: string[]; showUnchanged: boolean; expected: string[] }>([
		{
			name: "folders come before files, each level deeper",
			closed: [],
			showUnchanged: false,
			expected: [
				"0 dir A",
				"1 dir A/One",
				"2 file A/One/new.flac",
				"1 file A/top.flac",
				"0 dir B",
				"1 file B/b.flac",
			],
		},
		{
			name: "a folded folder hides everything under it",
			closed: ["A"],
			showUnchanged: false,
			expected: ["0 dir A", "0 dir B", "1 file B/b.flac"],
		},
		{
			name: "unchanged files are counted after a folder's own files",
			closed: ["A/One", "B"],
			showUnchanged: true,
			expected: ["0 dir A", "1 dir A/One", "1 file A/top.flac", "1 unchanged 3", "0 dir B"],
		},
	])("$name", ({ closed, showUnchanged, expected }) => {
		const root = buildTree(items, folders, showUnchanged);
		expect(treeRows(root, new Set(closed), showUnchanged).map(describeRow)).toEqual(expected);
	});
});

describe("tickable", () => {
	it.each<{ name: string; item: ReviewItem; expected: boolean }>([
		{ name: "a send", item: send("upload", "a.flac"), expected: true },
		{ name: "an update", item: bring("update", "a.flac"), expected: true },
		{
			name: "a conflict is ticked only by choosing a copy",
			item: bring("conflict", "a.flac"),
			expected: false,
		},
		{
			name: "a file only there has a choice, not a tick",
			item: there("a.flac", { pull: true }),
			expected: false,
		},
	])("$name", ({ item, expected }) => {
		expect(tickable([item], () => undefined).length > 0).toBe(expected);
	});
});
