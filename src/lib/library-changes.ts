import type { LibraryChange } from "#/lib/api.ts";
import { countOf } from "#/lib/format.ts";
import type { Op } from "#/lib/ops.ts";

/** "1 song", "1,200 songs". */
export function songs(n: number): string {
	return countOf(n, "song");
}

/** What a change is about: the item's name, or what the songs' data is called. */
export function changeTitle(change: LibraryChange): string {
	switch (change.kind) {
		case "analysis":
			return "BPM, key and beat grids";
		case "cues":
			return "Hot cues and start cues";
		case "tag_custom":
			return "Tag Database values";
		case "song_tags":
			return "Tags in the songs' files";
		case "covers":
			return "Covers";
		case "songs_moved":
			return "Songs moved or renamed";
		case "songs_added":
			return "Songs added";
		case "ignored_paths":
			return "Files ignored on the Remote Library";
		default:
			return change.name || "Unnamed";
	}
}

/** What a sync did to one item, as an op: made or brought back, deleted, moved, or changed. */
export function changeOp(change: LibraryChange): Op {
	if (change.standing === "deleted") {
		return "remove";
	}
	if (change.standing === "created" || change.standing === "restored") {
		return "add";
	}
	if (change.kind === "songs_added") {
		return "add";
	}
	return change.kind === "songs_moved" ? "move" : "change";
}

/** The changes that are about the songs as a whole and say how many. */
const COUNTED_IN_SONGS: ReadonlySet<LibraryChange["kind"]> = new Set([
	"analysis",
	"cues",
	"song_tags",
	"covers",
	"songs_moved",
	"songs_added",
]);

/** What a sync did to one item, as short facts in the order they matter. */
export function changeFacts(change: LibraryChange): string[] {
	if (COUNTED_IN_SONGS.has(change.kind)) {
		return [songs(change.count)];
	}
	if (change.kind === "tag_custom") {
		return [change.count === 1 ? "1 value" : `${change.count.toLocaleString()} values`];
	}
	if (change.kind === "ignored_paths") {
		return [change.count === 1 ? "1 path" : `${change.count.toLocaleString()} paths`];
	}
	if (change.kind === "library_setting") {
		return ["Changed for everyone"];
	}
	const facts: [applies: boolean, text: string][] = [
		[change.standing === "deleted", "Deleted"],
		[change.standing === "restored", "Restored"],
		[change.standing === "created", "New"],
		[change.mergedInto !== null, `Merged into ${change.mergedInto}`],
		[change.renamedFrom !== null, `Renamed from ${change.renamedFrom}`],
		[change.rulesChanged, "Rules changed"],
		[change.iconChanged, "Icon changed"],
		[change.oneOfChanged, "One subtag per song changed"],
		[change.exportNameChanged, "Export name changed"],
		[change.namingChanged, "Naming changed"],
		[change.moved, "Moved"],
		[change.groupByChanged, "Group by changed"],
		[change.songsAdded > 0, `${songs(change.songsAdded)} added`],
		[change.songsRemoved > 0, `${songs(change.songsRemoved)} removed`],
		[change.songsMoved > 0, `${songs(change.songsMoved)} moved`],
	];
	return facts.filter(([applies]) => applies).map(([, text]) => text);
}

/** Who made a sync's changes: "studio-mac", "studio-mac and booth", "3 devices". */
export function changedBy(by: readonly string[]): string {
	if (by.length === 0) {
		return "Another device";
	}
	if (by.length <= 2) {
		return by.join(" and ");
	}
	return `${by.length} devices`;
}
