import type { FileOp } from "#/components/file-ops.tsx";
import type { Resolution, SyncAction, TargetPlan } from "#/lib/api.ts";
import { compareText } from "#/lib/compare-text.ts";
import type { Op } from "#/lib/ops.ts";
import {
	type IncomingAction,
	isSettled,
	type PushAction,
	type ThereChoice,
	type ThereFile,
} from "#/lib/sync-choices.ts";

/** A library file the push puts on the destination: new, changed or moved. */
export type SendAction = PushAction & { kind: "upload" | "replace" | "move" };

export const isSend = (a: PushAction): a is SendAction => a.kind !== "delete";

/** One file of a destination's review, whichever way it goes. */
export type ReviewItem =
	| { side: "send"; action: SendAction }
	| { side: "bring"; action: IncomingAction }
	| { side: "there"; file: ThereFile };

/** Says what each destination-only file is set to. */
export type ThereLookup = (f: ThereFile) => ThereChoice;

/** Unique within one destination's review. */
export type ItemKey = string & { readonly __brand: "ItemKey" };

export const itemKey = (i: ReviewItem): ItemKey =>
	(i.side === "there" ? `there:${i.file.key}` : `action:${i.action.id}`) as ItemKey;

/** Where the file is on the destination after the sync (a move's new path). */
export const relOf = (i: ReviewItem): readonly string[] =>
	i.side === "there" ? i.file.rel : i.action.rel;

export const nameOf = (i: ReviewItem): string => relOf(i).at(-1) ?? "";

/** The library song a file is, when the plan knows it. */
export const trackIdOf = (i: ReviewItem): number | null =>
	i.side === "there" ? (i.file.remove?.trackId ?? null) : i.action.trackId;

/** Every file of a destination's review, sends first, then edits there, then only there. */
export function reviewItems(
	send: readonly SendAction[],
	incoming: readonly IncomingAction[],
	there: readonly ThereFile[],
): ReviewItem[] {
	return [
		...send.map((action): ReviewItem => ({ side: "send", action })),
		...incoming.map((action): ReviewItem => ({ side: "bring", action })),
		...there.map((file): ReviewItem => ({ side: "there", file })),
	];
}

/** What the user has chosen that decides what happens to a file. */
export interface ReviewDecisions {
	there: ThereLookup;
	choiceOf: (a: IncomingAction) => Resolution | undefined;
}

/** What an edit there does here: a file both sides changed waits until its choice settles it. */
function incomingOp(a: IncomingAction, choice: Resolution | undefined): Op {
	if (!isSettled(a, choice)) {
		return "wait";
	}
	if (a.kind === "conflict" && choice?.keep === "mine") {
		return "replace";
	}
	return a.kind === "merge" ? "change" : "download";
}

/** What happens to a file, by what the user has chosen for it. */
export function opOf(item: ReviewItem, decide: ReviewDecisions): Op {
	switch (item.side) {
		case "there":
			return THERE_OP[decide.there(item.file)];
		case "send":
			return item.action.kind;
		case "bring":
			return incomingOp(item.action, decide.choiceOf(item.action));
	}
}

const THERE_OP: Record<ThereChoice, Op> = { pull: "download", delete: "remove", leave: "skip" };

/** A file of the review as its rows show it: the item, and what happens to it. */
export type ReviewFile = FileOp & { item: ReviewItem };

export function reviewFile(item: ReviewItem, decide: ReviewDecisions): ReviewFile {
	return {
		key: itemKey(item),
		op: opOf(item, decide),
		path: relOf(item),
		from: item.side === "send" ? item.action.from : null,
		size: item.side === "there" ? item.file.size : item.action.size,
		item,
	};
}

/**
 * Changes a select-all box covers: sends, and edits there that are settled. A conflict is only
 * ticked by choosing a copy, so it is never ticked in bulk.
 */
export function tickable(
	items: readonly ReviewItem[],
	choiceOf: (a: IncomingAction) => Resolution | undefined,
): SyncAction[] {
	return items.flatMap((i): SyncAction[] => {
		if (i.side === "send") {
			return [i.action];
		}
		if (
			i.side === "bring" &&
			i.action.kind !== "conflict" &&
			isSettled(i.action, choiceOf(i.action))
		) {
			return [i.action];
		}
		return [];
	});
}

// ---- Paths ----------------------------------------------------------------

/** What a file's folders say of its album. */
export interface AlbumInfo {
	album: string;
	artist: string;
}

/** A file's album and artist from its path, `Artist/Album/file`, for files the library lacks. */
export const albumFromPath = (rel: readonly string[]): AlbumInfo => ({
	album: rel.length >= 2 ? (rel.at(-2) ?? "") : "",
	artist: rel.length >= 3 ? (rel.at(-3) ?? "") : "",
});

const compare = compareText;

// ---- Folders --------------------------------------------------------------

/** A file in the after-sync tree. A ghost is a moved file at the path it leaves. */
export type TreeEntry =
	| { item: ReviewItem; ghost: false }
	| { item: ReviewItem & { side: "send" }; ghost: true };

export interface TreeFolder {
	name: string;
	/** Its path on the destination, joined with `/`; the root is "". */
	path: string;
	folders: TreeFolder[];
	entries: TreeEntry[];
	/** Files directly in it that the sync leaves as they are. */
	unchanged: number;
	/** Something below it is in the review. */
	busy: boolean;
}

/** Where the file is on the destination now, if it is there yet. */
function currentRel(item: ReviewItem): readonly string[] | null {
	if (item.side === "there") {
		return item.file.rel;
	}
	const a = item.action;
	if (a.kind === "upload") {
		return null;
	}
	return a.kind === "move" ? a.from : a.rel;
}

const dirKey = (rel: readonly string[]) => rel.slice(0, -1).join("/");

/** The name a tree entry shows: a ghost shows the name it had before the move. */
const entryName = (e: TreeEntry): string =>
	e.ghost ? (e.item.action.from?.at(-1) ?? "") : nameOf(e.item);

interface Draft {
	name: string;
	path: string;
	kids: Map<string, Draft>;
	entries: TreeEntry[];
}

/**
 * The destination's folders as they will be after the sync. A moved file shows at its new path
 * and as a ghost at its old one. Folders with nothing in the review are left out unless
 * `showUnchanged`; `folders` (from the plan) supplies them and the unchanged counts.
 */
export function buildTree(
	items: readonly ReviewItem[],
	folders: TargetPlan["folders"],
	showUnchanged: boolean,
): TreeFolder {
	const root: Draft = { name: "", path: "", kids: new Map(), entries: [] };
	const at = (dir: readonly string[]) =>
		dir.reduce((node, part) => {
			let next = node.kids.get(part);
			if (!next) {
				next = {
					name: part,
					path: node.path ? `${node.path}/${part}` : part,
					kids: new Map(),
					entries: [],
				};
				node.kids.set(part, next);
			}
			return next;
		}, root);
	for (const item of items) {
		at(relOf(item).slice(0, -1)).entries.push({ item, ghost: false });
		if (item.side === "send" && item.action.kind === "move" && item.action.from) {
			at(item.action.from.slice(0, -1)).entries.push({ item, ghost: true });
		}
	}
	const files = new Map<string, number>();
	for (const f of folders) {
		files.set(f.rel.join("/"), f.files);
		if (showUnchanged) {
			at(f.rel);
		}
	}
	const touched = new Map<string, number>();
	for (const item of items) {
		const rel = currentRel(item);
		if (rel) {
			const k = dirKey(rel);
			touched.set(k, (touched.get(k) ?? 0) + 1);
		}
	}
	const finish = (d: Draft): TreeFolder => {
		const kids = [...d.kids.values()]
			.map(finish)
			.filter((k) => k.busy || showUnchanged)
			.sort((a, b) => compare(a.name, b.name));
		return {
			name: d.name,
			path: d.path,
			folders: kids,
			entries: d.entries.toSorted((a, b) => compare(entryName(a), entryName(b))),
			unchanged: Math.max(0, (files.get(d.path) ?? 0) - (touched.get(d.path) ?? 0)),
			busy: d.entries.length > 0 || kids.some((k) => k.busy),
		};
	};
	return finish(root);
}

/** One line of the tree as shown: a folder, a file, or how many files a folder leaves alone. */
export type TreeRow =
	| { type: "folder"; folder: TreeFolder; depth: number; open: boolean }
	| { type: "entry"; entry: TreeEntry; depth: number }
	| { type: "unchanged"; path: string; count: number; depth: number };

/** Every review item in a folder and below. */
export const itemsUnder = (f: TreeFolder): ReviewItem[] => [
	...f.entries.flatMap((e) => (e.ghost ? [] : [e.item])),
	...f.folders.flatMap(itemsUnder),
];

/**
 * The tree's lines top to bottom: each folder, then (unless `closed`) its subfolders and files.
 * With `showUnchanged`, a folder's files left alone are counted after its own files.
 */
export function treeRows(
	root: TreeFolder,
	closed: ReadonlySet<string>,
	showUnchanged: boolean,
): TreeRow[] {
	const rows: TreeRow[] = [];
	const walk = (f: TreeFolder, depth: number) => {
		for (const folder of f.folders) {
			const open = !closed.has(folder.path);
			rows.push({ type: "folder", folder, depth, open });
			if (open) {
				walk(folder, depth + 1);
			}
		}
		for (const entry of f.entries) {
			rows.push({ type: "entry", entry, depth });
		}
		if (showUnchanged && f.unchanged > 0) {
			rows.push({ type: "unchanged", path: f.path, count: f.unchanged, depth });
		}
	};
	walk(root, 0);
	return rows;
}
