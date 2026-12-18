import type { BackupRun, BackupStatus, BackupView, SyncTarget, Track } from "#/lib/api.ts";
import { HOUR, NOW } from "./fake-library.ts";

/** The made-up Backups: what each holds and how its last run went (`backup.rs`). */
export interface FakeBackup {
	status: BackupStatus;
	lastRun: BackupRun | null;
	/** The songs it holds, by id. */
	songs: Set<number>;
	canTakeOver: boolean;
}

export const newBackup = (): FakeBackup => ({
	status: { kind: "notYet" },
	lastRun: null,
	songs: new Set(),
	canTakeOver: false,
});

const NOTHING_DONE = {
	uploaded: 0,
	moved: 0,
	replaced: 0,
	removed: 0,
	failed: 0,
	errors: [],
	foreign: 0,
	foreignSongs: 0,
	held: 0,
} satisfies Partial<BackupRun>;

/** A Backup that holds `songs`, with other files in its folder and a run a while ago. */
export function settledBackup(songs: readonly Track[]): FakeBackup {
	return {
		status: { kind: "upToDate" },
		lastRun: {
			...NOTHING_DONE,
			startedAt: NOW - HOUR - 95,
			finishedAt: NOW - HOUR,
			outcome: { kind: "upToDate" },
			uploaded: 3,
			moved: 1,
			replaced: 2,
			foreign: 5,
			foreignSongs: 2,
		},
		songs: new Set(songs.map((song) => song.id)),
		canTakeOver: false,
	};
}

const isStreamed = (track: Track) => track.fileState === "streamed";

export function viewOf(
	target: SyncTarget,
	backup: FakeBackup,
	tracks: readonly Track[],
): BackupView {
	const held = tracks.filter((track) => backup.songs.has(track.id));
	return {
		targetId: target.id,
		status: backup.status,
		lastRun: backup.lastRun,
		songsHeld: held.length,
		bytesHeld: held.reduce((sum, track) => sum + track.size, 0),
		streamedNotIncluded: tracks.filter(isStreamed).length,
		databaseCheckedAt: backup.lastRun?.finishedAt ?? null,
		canTakeOver: backup.canTakeOver,
	};
}

/**
 * One run of a made-up Backup, worked through a song at a time, so the page can send the events
 * the real backend sends between them.
 */
export interface BackupWork {
	targetId: number;
	/** Where each song to copy goes on the destination, in the order they are sent. */
	files: readonly string[];
	start: () => void;
	finishFile: (index: number) => void;
	/** Notes the run on the Backup and answers with it. */
	finish: () => BackupRun;
}

export function backupWork(
	targetId: number,
	backup: FakeBackup,
	tracks: readonly Track[],
	placeOf: (track: Track) => string,
): BackupWork {
	const unsent = tracks.filter((track) => !(backup.songs.has(track.id) || isStreamed(track)));
	const now = () => Math.floor(Date.now() / 1000);
	const startedAt = now();
	return {
		targetId,
		files: unsent.map(placeOf),
		start: () => {
			backup.status = { kind: "running" };
		},
		finishFile: (index) => {
			const song = unsent[index];
			if (song !== undefined) {
				backup.songs.add(song.id);
				song.syncedCount += 1;
			}
		},
		finish: () => {
			const run: BackupRun = {
				...NOTHING_DONE,
				startedAt,
				finishedAt: now(),
				outcome: { kind: "upToDate" },
				uploaded: unsent.length,
				foreign: backup.lastRun?.foreign ?? 0,
				foreignSongs: backup.lastRun?.foreignSongs ?? 0,
			};
			backup.status = run.outcome;
			backup.lastRun = run;
			return run;
		},
	};
}
