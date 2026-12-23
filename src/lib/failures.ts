import type { ChangeRow, Detail } from "#/lib/moments.ts";
import { PLATFORM } from "#/lib/platform.ts";
import type { FolderPath } from "#/lib/value-change.ts";

/** A file that failed, and why. */
export interface Failure {
	/** Folder by folder; empty for a failure that is about no file. */
	path: FolderPath;
	reason: string;
	/** What was not done, before the reason: "Not uploaded". */
	undone?: string;
}

/** What a reason means, in words that say what happened, and what to do about it. */
interface Meaning {
	reason: RegExp;
	/** Stands for the reason, where the reason says it in the code's words. */
	title?: string;
	fix: string;
}

const NO_ACCESS_FIX: Record<typeof PLATFORM, string> = {
	mac: "System Settings → Privacy & Security → Files & Folders: allow dubpl8.",
	windows: "Turn off read-only, or allow dubpl8 in Controlled folder access.",
	linux: "Check the folder's permissions, or that its drive is not read-only.",
};

/** The first that matches is the one shown. */
const MEANINGS: readonly Meaning[] = [
	{
		reason: /^(a file is already at that path|destination path already exists)$/,
		title: "A file is already at the new path",
		fix: "Nothing was overwritten. Remove or rename the file that is there, then sync again.",
	},
	{
		reason: /^source changed since review$/,
		title: "The file changed after the review",
		fix: "Someone edited it there while you were reviewing. Sync again to compare.",
	},
	{
		reason: /^not changed, backup failed/,
		title: "The backup failed, so the file was left alone",
		fix: "Free up space or check access to the backup folder, then sync again.",
	},
	{ reason: /operation not permitted|permission denied/i, fix: NO_ACCESS_FIX[PLATFORM] },
	{
		reason: /access denied|\b40[13]\b/i,
		fix: "Check the key's permissions and bucket name.",
	},
	{
		reason: /unreachable|out of reach|did not answer|timed out|dns|connect/i,
		fix: "Check the connection.",
	},
	{ reason: /MKCOL 409/i, fix: "Check the shared folder exists and is writable." },
	{ reason: /no such file|not found/i, fix: "Rescan your library." },
];

/** Files that failed for one reason. */
export interface FailureGroup {
	title: string;
	fix: string | null;
	count: number;
	rows: readonly ChangeRow[];
}

/** A path as its folders and its file. */
export const folderPath = (path: string): FolderPath =>
	path.split(/[\\/]/).filter((piece) => piece !== "");

/** Splits the `folder/song.mp3: reason` line the backend writes into its path and its reason. */
export function readFailure(message: string): Failure {
	const at = message.search(/\.[A-Za-z0-9]{2,5}: /);
	if (at < 0) {
		return { path: [], reason: message };
	}
	const cut = message.indexOf(": ", at);
	return { path: folderPath(message.slice(0, cut)), reason: message.slice(cut + 2) };
}

/** Failures the backend names by the whole path of a song's file. */
export const failedSongs = (songs: readonly { path: string; reason: string }[]): Failure[] =>
	songs.map(({ path, reason }) => ({ path: folderPath(path), reason }));

/** A file's folder on a line of its own; nothing for one at the top or named without its place. */
export const folderDetail = (path: FolderPath): Detail[] =>
	path.length > 1 ? [{ kind: "folder", path: path.slice(0, -1) }] : [];

/** Failures gathered under what went wrong, in the order the reasons first come up. */
export function failureGroups(failures: readonly Failure[]): FailureGroup[] {
	const groups = new Map<string, FailureGroup & { rows: ChangeRow[] }>();
	for (const { path, reason, undone } of failures) {
		const meaning = MEANINGS.find((candidate) => candidate.reason.test(reason));
		const said = meaning?.title ?? reason;
		const title = undone === undefined ? said : `${undone}: ${said}`;
		const group = groups.get(title) ?? {
			title,
			fix: meaning?.fix ?? null,
			count: 0,
			rows: [],
		};
		group.count += 1;
		if (path.length > 0) {
			group.rows.push({
				key: `${title}/${path.join("/")}/${group.count}`,
				op: "fail",
				subject: { kind: "file", path },
				details: folderDetail(path),
			});
		}
		groups.set(title, group);
	}
	return [...groups.values()];
}
