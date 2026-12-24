import type { Device, LibraryHome } from "#/lib/api.ts";
import type { HistorySearch, HistoryView, OldRemoteHistory } from "#/lib/place-routes.ts";

/**
 * The histories the History page offers. Outside a library nothing comes from other devices, and
 * song files are synced only by a device with files of its own, to a library kept elsewhere: in
 * the library folder they are everyone's already.
 */
export function historyViews(home: LibraryHome, songs: Device["songs"]): readonly HistoryView[] {
	if (home.kind === "none") {
		return ["edits"];
	}
	return home.kind === "target" && songs === "folder"
		? ["edits", "changes", "files"]
		: ["edits", "changes"];
}

/** The history that shows: the one asked for where it is offered, else every edit. */
export function shownHistoryView(
	asked: HistoryView | undefined,
	offered: readonly HistoryView[],
): HistoryView {
	return asked !== undefined && offered.includes(asked) ? asked : "edits";
}

/**
 * What the History page shows for an address of the Remote Library's old History tab, which opened
 * on what other devices changed.
 */
export function historyOfOldRemoteTab({ view, device, kind }: OldRemoteHistory): HistorySearch {
	const filtered = device !== undefined || kind !== undefined;
	return { device, kind, view: view ?? (filtered ? "edits" : "changes") };
}
