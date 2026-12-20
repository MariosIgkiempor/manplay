import type { PlaylistChange, UsbDiff, UsbOutputs } from "#/lib/api.ts";
import { plural } from "#/lib/export-selection.ts";
import { formatBytes } from "#/lib/format.ts";

/** What an export that takes something off the drive asks before it starts. */
export interface ExportQuestion {
	/** The action in a few words: the question, and its answer. */
	label: string;
	effects: readonly { tone: "lost" | "kept" | "warn"; what: string }[];
}

const BACKUP_FOLDER = "PIONEER/manplay-backup";

const countOf = (diff: UsbDiff, change: PlaylistChange["change"]) =>
	diff.playlists.filter((p) => p.change === change).length;

/** Names joined as a sentence lists them. */
const both = (parts: readonly string[]) => parts.join(" and ");

/** The rekordbox libraries that go, by name. */
function librariesRemoved({ formatRemovals: gone }: UsbDiff): string | null {
	if (gone.deviceLibrary && gone.oneLibrary) {
		return "rekordbox library";
	}
	if (gone.deviceLibrary) {
		return "Device Library";
	}
	return gone.oneLibrary ? "OneLibrary" : null;
}

/** "3 playlists and 1 folder": what else goes with the drive's other playlists. */
function playlistsRemoved(diff: UsbDiff): string | null {
	const parts = [
		[countOf(diff, "removed"), "playlist"],
		[diff.foldersRemoved, "folder"],
	] as const;
	const named = parts.filter(([n]) => n > 0).map(([n, what]) => plural(n, what));
	return named.length === 0 ? null : both(named);
}

function playlistsLine(gone: string, outputs: UsbOutputs): string {
	const alsoIn = [outputs.serato && "Serato crates", outputs.virtualDj && "VirtualDJ lists"].filter(
		(name) => name !== false,
	);
	return alsoIn.length === 0 ? gone : `${gone}, with their ${both(alsoIn)}`;
}

function takenOutLine(diff: UsbDiff): { songs: number; line: string } {
	const lists = diff.playlists.filter((p) => p.takenOut.length > 0);
	const songs = lists.reduce((n, p) => n + p.takenOut.length, 0);
	const from = lists.length === 1 ? (lists[0]?.name ?? "") : plural(lists.length, "playlist");
	return { songs, line: `${plural(songs, "song")} taken out of ${from}` };
}

/** The action named by the most that goes: files first, then playlists, then a format's library. */
function labelOf(diff: UsbDiff, takenOut: number): string {
	const playlists = playlistsRemoved(diff);
	const library = librariesRemoved(diff);
	if (diff.delete.length > 0) {
		return `Export and delete ${plural(diff.delete.length, "song")}`;
	}
	if (playlists !== null) {
		return `Export and remove ${playlists}`;
	}
	if (library !== null) {
		return `Export and remove the ${library}`;
	}
	return diff.formatRemovals.playlistFolders
		? "Export and remove the playlist folders"
		: `Export and take out ${plural(takenOut, "song")}`;
}

/** What to ask before an export that removes or deletes anything; null for one that only adds. */
export function exportQuestion(diff: UsbDiff, outputs: UsbOutputs): ExportQuestion | null {
	const playlists = playlistsRemoved(diff);
	const library = librariesRemoved(diff);
	const takenOut = takenOutLine(diff);
	const lost = [
		diff.delete.length > 0 &&
			`${plural(diff.delete.length, "song")}, ${formatBytes(diff.deleteBytes)}`,
		playlists !== null && playlistsLine(playlists, outputs),
		takenOut.songs > 0 && takenOut.line,
		library !== null && `The ${library}, as its format is off`,
		diff.formatRemovals.playlistFolders &&
			"The playlist folders, as Folders is off. Their songs go back to Contents",
	].filter((line) => line !== false);
	if (lost.length === 0) {
		return null;
	}
	const effects: ExportQuestion["effects"] = [
		...lost.map((what) => ({ tone: "lost" as const, what })),
		...(diff.backsUp
			? [{ tone: "kept" as const, what: `A copy of the drive's library, in ${BACKUP_FOLDER}` }]
			: []),
		...(diff.delete.length > 0
			? [{ tone: "warn" as const, what: "Deleted songs are not backed up" }]
			: []),
	];
	return { label: labelOf(diff, takenOut.songs), effects };
}

/** What an export leaves of the drive's space. */
export interface ExportSpace {
	adding: number;
	fits: boolean;
	/** Free afterwards. */
	left: number;
	/** What has to be freed before it fits. */
	missing: number;
}

export function exportSpace(diff: UsbDiff, freeBytes: number): ExportSpace {
	const adding = diff.copyBytes + diff.folderCopyBytes;
	return {
		adding,
		fits: diff.neededBytes <= freeBytes,
		left: Math.max(0, freeBytes - adding + diff.deleteBytes),
		missing: Math.max(0, diff.neededBytes - freeBytes),
	};
}

/** "6 songs to copy, 58 MB": what an export writes, for the line under the list. */
export function copyLine(diff: UsbDiff): string {
	const { adding } = exportSpace(diff, 0);
	if (diff.copySongs === 0) {
		return adding === 0
			? "Nothing to copy"
			: `${formatBytes(adding)} to copy into playlist folders`;
	}
	return `${plural(diff.copySongs, "song")} to copy, ${formatBytes(adding)}`;
}
