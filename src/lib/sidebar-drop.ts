import type { Track } from "#/lib/api.ts";
import type { DropSide, DropVerdict } from "#/lib/drag-drop.ts";
import type { TagParentKey } from "#/lib/sidebar-order.ts";
import { TAG_SEP, tagLeaf, tagWithin } from "#/lib/tag-tree.ts";

/** What songs can be dropped on in the sidebar. */
export type SongTarget =
	| { kind: "playlist"; id: number; name: string }
	| { kind: "smart"; name: string }
	| { kind: "tag"; name: string };

const songs = (n: number) => (n === 1 ? "1 song" : `${n.toLocaleString()} songs`);

/** The songs among `tracks` that do not carry the tag `name` itself yet. */
export function untaggedWith(tracks: readonly Track[], name: string): Track[] {
	const lower = name.toLowerCase();
	return tracks.filter((t) => !t.tags.some((tag) => tag.toLowerCase() === lower));
}

/** What dropping `tracks` on `target` would do. */
export function songDropVerdict(tracks: readonly Track[], target: SongTarget): DropVerdict {
	switch (target.kind) {
		case "playlist":
			return { accepts: true, verb: `Add ${songs(tracks.length)} to “${target.name}”` };
		case "smart":
			return { accepts: false, reason: "Smart playlists fill themselves" };
		case "tag": {
			const missing = untaggedWith(tracks, target.name).length;
			const label = tagLeaf(target.name);
			return missing === 0
				? {
						accepts: false,
						reason:
							tracks.length === 1 ? `Already tagged “${label}”` : `All already tagged “${label}”`,
					}
				: { accepts: true, verb: `Tag ${songs(missing)} “${label}”` };
		}
	}
}

/** The tag a tag sits under, lowercased: `""` at the top level. */
export function tagParentKey(name: string): TagParentKey {
	const cut = name.lastIndexOf(TAG_SEP);
	return cut < 0 ? "" : name.slice(0, cut).toLowerCase();
}

/** The tag `name` sits under, as written; `null` at the top level. */
function tagParent(name: string): string | null {
	const cut = name.lastIndexOf(TAG_SEP);
	return cut < 0 ? null : name.slice(0, cut);
}

/** What dropping a tag next to or into another does to it. */
export type TagMove =
	/** It stays under the same tag; only its place among its siblings changes. */
	| { kind: "reorder" }
	/** It moves under another tag (or to the top), taking its subtags; `merges` when that name is taken. */
	| { kind: "rename"; to: string; merges: boolean }
	| { kind: "refused"; reason: string };

/**
 * What dropping the tag `moved` on `side` of `target` does: beside it puts it among `target`'s
 * siblings, into it puts it under `target`. `target` `null` is the Tags heading: the top level.
 * `exists` tells whether a tag of a name is already there (moving onto it merges the two).
 */
export function tagMoveFor(
	moved: string,
	target: string | null,
	side: DropSide,
	exists: (name: string) => boolean,
): TagMove {
	if (target !== null && tagWithin(target, moved)) {
		return target.toLowerCase() === moved.toLowerCase() && side !== "into"
			? { kind: "reorder" }
			: { kind: "refused", reason: "A tag can't go inside itself" };
	}
	const parent = newParent(target, side);
	const to = parent === null ? tagLeaf(moved) : `${parent}${TAG_SEP}${tagLeaf(moved)}`;
	if (to.toLowerCase() !== moved.toLowerCase()) {
		return { kind: "rename", to, merges: exists(to) };
	}
	if (side !== "into" && target !== null) {
		return { kind: "reorder" };
	}
	return {
		kind: "refused",
		reason: parent === null ? "Already at the top" : `Already in “${tagLeaf(parent)}”`,
	};
}

/** The tag a tag dropped on `side` of `target` goes under; `null` at the top level. */
function newParent(target: string | null, side: DropSide): string | null {
	if (target === null) {
		return null;
	}
	return side === "into" ? target : tagParent(target);
}

/** What a tag move says on the dragged card. */
export function tagMoveVerdict(move: TagMove, target: string | null, side: DropSide): DropVerdict {
	switch (move.kind) {
		case "refused":
			return { accepts: false, reason: move.reason };
		case "reorder":
			return { accepts: true, verb: "Move here" };
		case "rename": {
			if (move.merges) {
				return { accepts: true, verb: `Merge into “${move.to}”` };
			}
			const parent = newParent(target, side);
			return {
				accepts: true,
				verb: parent === null ? "Move to the top level" : `Move into “${tagLeaf(parent)}”`,
			};
		}
	}
}
