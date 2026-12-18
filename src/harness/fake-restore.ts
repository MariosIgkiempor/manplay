import type {
	Aside,
	AsideFolder,
	BackupOwner,
	CopyName,
	RestoreContents,
	RestoreCounts,
	RestoreState,
	RestoreView,
	SyncTarget,
	Track,
} from "#/lib/api.ts";
import { DAY, HOUR, NOW } from "./fake-library.ts";
import { NAS_TARGET_ID, R2_TARGET_ID, relOf } from "./fake-places.ts";

/** The made-up restores: what a Backup holds, and one restore's way to the restart. */

/** The computer the Backups that are not this device's came from. */
export const OLD_DEVICE = "old-macbook";

export const NOT_RESTORING: RestoreView = {
	state: { kind: "none" },
	restore: null,
	restored: null,
	rejoin: null,
};

const copy = (at: number, size: number) => ({
	name: `${new Date(at * 1000).toISOString().slice(0, 19).replaceAll(":", "")}Z.db.gz` as CopyName,
	at,
	size,
});

const dayOf = (at: number) => new Date(at * 1000).toISOString().slice(0, 10) as AsideFolder;

/** A few songs the Backup set aside, the newest first. */
function asideOf(songs: readonly Track[]): Aside[] {
	return songs.slice(0, 7).map((song, index) => {
		const at = NOW - (index + 1) * 2 * DAY;
		return { folder: dayOf(at), path: relOf(song), size: song.size, at };
	});
}

/** What a destination has to restore: nothing on the Remote Library. */
export function contentsOf(
	target: SyncTarget,
	owner: BackupOwner,
	songs: readonly Track[],
): RestoreContents {
	if (target.id === NAS_TARGET_ID && target.libraryName !== null) {
		return { owner: { kind: "unknown" }, copies: [], aside: [] };
	}
	const copies = [HOUR, DAY + 3 * HOUR, 2 * DAY + 5 * HOUR, 9 * DAY, 29 * DAY];
	return {
		owner,
		copies: copies.map((ago, index) => copy(NOW - ago, 2_400_000 - index * 60_000)),
		aside: asideOf(songs),
	};
}

const RESTORED: RestoreCounts = {
	downloaded: 108,
	alreadyHere: 9,
	replaced: 2,
	failed: 0,
	errors: [],
	missing: 3,
};

/** After the restart that ended a restore on a new computer. */
export const RESTORED_VIEW: RestoreView = {
	...NOT_RESTORING,
	restored: {
		targetId: R2_TARGET_ID,
		copyAt: NOW - DAY - 3 * HOUR,
		restoredAt: NOW - 120,
		counts: RESTORED,
	},
	rejoin: { name: "Booth Library", targetId: NAS_TARGET_ID },
};

/** Every state a made-up whole restore goes through, the last of which waits for the restart. */
export function restoreStates(songs: readonly Track[]): RestoreState[] {
	const total = songs.length;
	return [
		{ kind: "listing" },
		...songs.map(
			(song, done): RestoreState => ({
				kind: "downloading",
				done,
				total,
				failed: 0,
				resumed: 0,
				current: done === 0 ? "" : relOf(song).join("/"),
			}),
		),
		{
			kind: "waitingForRestart",
			counts: { ...RESTORED, downloaded: total, alreadyHere: 0, replaced: 0, missing: 0 },
		},
	];
}
