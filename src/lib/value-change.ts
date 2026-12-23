import type { Cue } from "#/lib/cues.ts";
import type { Op } from "#/lib/ops.ts";
import { TAG_SEP } from "#/lib/tag-tree.ts";
import { diffText, type TextDiff } from "#/lib/text-diff.ts";

/** A library tag by its full path; null for one that is deleted and has no name any more. */
export type TagPath = string | null;
/** A playlist by its name; null for one that is deleted and has no name any more. */
export type PlaylistName = string | null;
/** A folder or a file's name, folder by folder; empty for the top of the library. */
export type FolderPath = readonly string[];

/**
 * A value that changed, by what kind of value it is, so both sides are drawn as that kind is drawn
 * everywhere. An empty side says a value was put in where there was none, or taken out.
 */
export type ValueChange =
	| { type: "text" | "figure" | "key"; was: string | null; now: string | null }
	| { type: "fileName"; was: string | null; now: string | null }
	/** The names a list tag holds: artists, genres. */
	| { type: "names"; was: readonly string[]; now: readonly string[] }
	/** Library tags a song or a rule lost (`was`) and got (`now`). */
	| { type: "tags"; was: readonly TagPath[]; now: readonly TagPath[] }
	| { type: "playlists"; was: readonly PlaylistName[]; now: readonly PlaylistName[] }
	| { type: "cues"; was: readonly Cue[]; now: readonly Cue[] }
	| { type: "folder"; was: FolderPath | null; now: FolderPath | null }
	/** Only the picture there is now can be shown: the old one is known by its hash alone. */
	| { type: "cover"; now: "picture" | "none"; trackId: number | null };

/** One value of a list that changed: kept, put in, taken out, or put in one other's place. */
export type ListPart<Value> =
	| { kind: "kept" | "added" | "removed"; value: Value }
	| { kind: "swapped"; from: Value; to: Value };

/**
 * What became of each value of a list, in the new order, the ones taken out last. One taken out
 * for one put in is a swap where `swaps` says those two can stand for each other.
 */
function listParts<Value>(
	was: readonly Value[],
	now: readonly Value[],
	swaps: (from: Value, to: Value) => boolean,
): ListPart<Value>[] {
	const added = now.filter((value) => !was.includes(value));
	const removed = was.filter((value) => !now.includes(value));
	const [from] = removed;
	const [to] = added;
	const swapped =
		added.length === 1 &&
		removed.length === 1 &&
		from !== undefined &&
		to !== undefined &&
		swaps(from, to);
	return [
		...now.map((value): ListPart<Value> => {
			if (was.includes(value)) {
				return { kind: "kept", value };
			}
			return swapped ? { kind: "swapped", from, to: value } : { kind: "added", value };
		}),
		...(swapped ? [] : removed.map((value): ListPart<Value> => ({ kind: "removed", value }))),
	];
}

/** What became of each name of a list tag; the same names in another order are one swap. */
export function nameParts(was: readonly string[], now: readonly string[]): ListPart<string>[] {
	const parts = listParts(was, now, () => true);
	return parts.every((part) => part.kind === "kept")
		? [{ kind: "swapped", from: was.join(", "), to: now.join(", ") }]
		: parts;
}

/** The tag's levels above its last one; null for a tag at the top and for one without a name. */
function parentOf(tag: TagPath): string | null {
	const end = tag?.lastIndexOf(TAG_SEP) ?? -1;
	return tag === null || end < 0 ? null : tag.slice(0, end);
}

/** What became of each tag. Only tags under the same one can stand for each other. */
export function tagParts(was: readonly TagPath[], now: readonly TagPath[]): ListPart<TagPath>[] {
	return listParts(was, now, (from, to) => {
		const parent = parentOf(from);
		return parent !== null && parent === parentOf(to);
	});
}

/** What became of each playlist a song is in: no playlist stands for another. */
export function playlistParts(
	was: readonly PlaylistName[],
	now: readonly PlaylistName[],
): ListPart<PlaylistName>[] {
	return listParts(was, now, () => false);
}

/** Above this many characters a text that mostly stayed shows only what differs. */
const LONG_TEXT = 24;

/** The difference in a long text that stayed at least half the same; null when both read whole. */
export function markedDifference(was: string, now: string): TextDiff | null {
	const longest = Math.max(was.length, now.length);
	if (longest <= LONG_TEXT) {
		return null;
	}
	const diff = diffText(was, now);
	const shared = diff.before.length + diff.after.length;
	return shared * 2 >= longest ? diff : null;
}

/** What became of one cue. */
export type CuePart =
	| { kind: "added"; cue: Cue }
	| { kind: "removed"; cue: Cue }
	| { kind: "changed"; was: Cue; now: Cue };

/** Memory cues closer than this are the same cue (`addMemory`). */
const SAME_CUE_SECONDS = 0.01;

const sameCue = (a: Cue, b: Cue) =>
	a.start === b.start && a.name === b.name && a.color === b.color && a.main === b.main;

/** The cue in `now` that `cue` became: the pad's, the start cue, or the memory cue at its time. */
function becameOf(cue: Cue, now: readonly Cue[]): Cue | undefined {
	if (cue.slot !== null) {
		return now.find((other) => other.slot === cue.slot);
	}
	return now.find(
		(other) =>
			other.slot === null &&
			other.main === cue.main &&
			(cue.main || Math.abs(other.start - cue.start) < SAME_CUE_SECONDS),
	);
}

/** What became of each cue, the pads in their order; cues that stayed as they were are left out. */
export function cueParts(was: readonly Cue[], now: readonly Cue[]): CuePart[] {
	const matched = new Set<Cue>();
	const parts: CuePart[] = was.flatMap((cue): CuePart[] => {
		const next = becameOf(cue, now);
		if (next === undefined) {
			return [{ kind: "removed", cue }];
		}
		matched.add(next);
		return sameCue(cue, next) ? [] : [{ kind: "changed", was: cue, now: next }];
	});
	const added = now
		.filter((cue) => !matched.has(cue))
		.map((cue): CuePart => ({ kind: "added", cue }));
	const placeOf = (part: CuePart) =>
		(part.kind === "changed" ? part.now.slot : part.cue.slot) ?? Number.POSITIVE_INFINITY;
	return [...parts, ...added].sort((a, b) => placeOf(a) - placeOf(b) || 0);
}

const sameList = (a: readonly unknown[], b: readonly unknown[]) =>
	a.length === b.length && a.every((value, i) => value === b[i]);

/** Whether both sides hold the same, so there is nothing to show. */
export function isUnchanged(change: ValueChange): boolean {
	switch (change.type) {
		case "names":
		case "tags":
		case "playlists":
			return sameList(change.was, change.now);
		case "cues":
			return cueParts(change.was, change.now).length === 0;
		case "folder":
			return change.was === null || change.now === null
				? change.was === change.now
				: sameList(change.was, change.now);
		case "cover":
			return false;
		default:
			return change.was === change.now;
	}
}

/** How many separate changes a value's change is, for the count of what a moment did. */
export function changesIn(change: ValueChange): { op: Op; n: number }[] {
	switch (change.type) {
		case "tags":
		case "playlists":
			return [
				{ op: "add", n: change.now.filter((name) => !change.was.includes(name)).length },
				{ op: "remove", n: change.was.filter((name) => !change.now.includes(name)).length },
			];
		case "names": {
			const added = change.now.filter((name) => !change.was.includes(name)).length;
			const removed = change.was.filter((name) => !change.now.includes(name)).length;
			// A name that takes another's place is one change; names only in another order are one too.
			return [{ op: "change", n: Math.max(added, removed, 1) }];
		}
		case "cues":
			return [{ op: "change", n: cueParts(change.was, change.now).length }];
		case "folder":
		case "fileName":
			return [{ op: "move", n: 1 }];
		default:
			return [{ op: "change", n: 1 }];
	}
}
