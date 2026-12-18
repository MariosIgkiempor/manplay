import { type LibraryHome, type SyncTarget, targetName } from "#/lib/api.ts";
import type { LibraryPlace } from "#/lib/queries.ts";

/** The last part of a folder path, for a library named after its folder. */
function lastFolder(root: string): string {
	return root.split(/[/\\]/).filter(Boolean).at(-1) ?? root;
}

/** What this device calls the library it is in, wherever it is kept; null outside one. */
export function homeLabel(home: LibraryHome, targets: readonly SyncTarget[]): string | null {
	switch (home.kind) {
		case "none":
			return null;
		case "folder":
			return home.name ?? lastFolder(home.root);
		case "target": {
			const target = targets.find((t) => t.id === home.targetId);
			return home.name ?? (target ? targetName(target) : "the shared library");
		}
	}
}

/** Where the library this device is in is kept; null outside one. */
export function homePlace(home: LibraryHome, targets: readonly SyncTarget[]): LibraryPlace | null {
	switch (home.kind) {
		case "none":
			return null;
		case "folder":
			return { kind: "folder" };
		case "target": {
			const target = targets.find((t) => t.id === home.targetId);
			return target ? { kind: "target", target } : null;
		}
	}
}

/** Whether the library this device is in is kept at `place`. */
export function isHome(home: LibraryHome, place: LibraryPlace): boolean {
	return place.kind === "folder"
		? home.kind === "folder"
		: home.kind === "target" && home.targetId === place.target.id;
}

/** How a sentence names a place: the machine and folder, or "your library folder". */
export function placeName(place: LibraryPlace): string {
	return place.kind === "target" ? targetName(place.target) : "your library folder";
}
