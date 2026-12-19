/**
 * Background work (syncs, analysis, downloads, reads of the music folder, exports to a drive), as
 * the status bar and the jobs card show it: how far each job is, what it is on, what it went
 * past, and the jobs that ended this session.
 */

/** The kinds of background work that report progress. */
export type JobKind =
	| "sync"
	| "backup"
	| "restore"
	| "analysis"
	| "analysisSave"
	| "songFetch"
	| "waveformUpload"
	| "waveformDownload"
	| "scan"
	| "usbExport";

/** Tells one job from another: a sync and a backup run once per destination, the rest once each. */
export type JobId = string & { readonly __brand: "JobId" };

/** Milliseconds since the Unix epoch, as `Date.now()` gives them. */
export type EpochMs = number;

/** Milliseconds between two moments. */
export type DurationMs = number;

/** A file or song a job went past, and when. */
export interface JobItem {
	name: string;
	at: EpochMs;
}

/** How far a job is, as one progress event from the backend says. */
export interface JobReport {
	id: JobId;
	kind: JobKind;
	title: string;
	done: number;
	total: number;
	failed: number;
	/** The item worked on now (or, for analysis, just finished); `null` between items. */
	current: string | null;
}

/**
 * What an ended job did, in words, for a job whose count of items does not say it: a read of the
 * music folder counts no files, and an export copies songs in one step of several.
 */
export interface JobOutcome {
	/** The status bar's words, e.g. "Music folder read: 2 new songs". */
	pill: string;
	/** The jobs card's line under the title, e.g. "6 songs copied, 4 playlists". */
	detail: string;
}

/** A job and what it did so far. */
export interface Job extends JobReport {
	startedAt: EpochMs;
	/** `done` at the first report, so the pace counts only what this run did. */
	doneAtStart: number;
	updatedAt: EpochMs;
	finishedAt: EpochMs | null;
	/** Items gone past, newest first; at most `RECENT_KEPT`. */
	recent: readonly JobItem[];
	outcome?: JobOutcome;
}

export interface JobsState {
	running: ReadonlyMap<JobId, Job>;
	/** Jobs that ended this session, newest first; at most `FINISHED_KEPT`. */
	finished: readonly Job[];
}

export const NO_JOBS: JobsState = { running: new Map(), finished: [] };

/** Items gone past that a job keeps, for the card to list. */
export const RECENT_KEPT = 50;

/** Ended jobs kept for the card. */
export const FINISHED_KEPT = 10;

/** How long an ended job stays in the status bar, so its end is seen. */
export const FINISHED_SHOWN_MS: DurationMs = 4000;

export function syncJobId(targetId: number): JobId {
	return `sync:${targetId}` as JobId;
}

export function backupJobId(targetId: number): JobId {
	return `backup:${targetId}` as JobId;
}

export function jobId(kind: Exclude<JobKind, "sync" | "backup">): JobId {
	return kind as JobId;
}

function pushRecent(recent: readonly JobItem[], name: string | null, at: EpochMs) {
	if (name === null || name === "" || recent[0]?.name === name) {
		return recent;
	}
	return [{ name, at }, ...recent].slice(0, RECENT_KEPT);
}

/** Takes in one progress report: starts the job, or moves it on. */
export function applyReport(state: JobsState, report: JobReport, now: EpochMs): JobsState {
	const before = state.running.get(report.id);
	const current = report.current === "" ? null : report.current;
	const job: Job = before
		? {
				...before,
				...report,
				current,
				updatedAt: now,
				recent:
					before.current !== current
						? pushRecent(before.recent, before.current, now)
						: before.recent,
			}
		: {
				...report,
				current,
				startedAt: now,
				doneAtStart: report.done,
				updatedAt: now,
				finishedAt: null,
				recent: [],
			};
	const running = new Map(state.running);
	running.set(report.id, job);
	return { ...state, running };
}

/** Puts a job in the status bar before it reports a count; a job already running is left as it is. */
export function startJob(
	state: JobsState,
	job: Pick<JobReport, "id" | "kind" | "title">,
	now: EpochMs,
): JobsState {
	return state.running.has(job.id)
		? state
		: applyReport(state, { ...job, done: 0, total: 0, failed: 0, current: null }, now);
}

/**
 * Ends a running job and keeps it among the finished; a job not running is left alone. `outcome`
 * says what it did when its count does not, and `failed` overrides the count of failures.
 */
export function finishJob(
	state: JobsState,
	id: JobId,
	now: EpochMs,
	outcome?: JobOutcome & { failed: number },
): JobsState {
	const job = state.running.get(id);
	if (!job) {
		return state;
	}
	const running = new Map(state.running);
	running.delete(id);
	const ended: Job = {
		...job,
		done: Math.max(job.done, job.total),
		current: null,
		updatedAt: now,
		finishedAt: now,
		recent: pushRecent(job.recent, job.current, now),
		...(outcome && {
			failed: outcome.failed,
			outcome: { pill: outcome.pill, detail: outcome.detail },
		}),
	};
	return { running, finished: [ended, ...state.finished].slice(0, FINISHED_KEPT) };
}

/** Forgets a running job that stopped before its end, so it never reads as done. */
export function dropJob(state: JobsState, id: JobId): JobsState {
	if (!state.running.has(id)) {
		return state;
	}
	const running = new Map(state.running);
	running.delete(id);
	return { ...state, running };
}

/** Ends every running job of `kinds` except `keep`, e.g. analysing once saving starts. */
export function finishKinds(
	state: JobsState,
	kinds: readonly JobKind[],
	now: EpochMs,
	keep?: JobId,
): JobsState {
	let next = state;
	for (const job of state.running.values()) {
		if (kinds.includes(job.kind) && job.id !== keep) {
			next = finishJob(next, job.id, now);
		}
	}
	return next;
}

export function clearFinished(state: JobsState): JobsState {
	return { ...state, finished: [] };
}

/** Items still to go. */
export function remainingItems(job: Job): number {
	return Math.max(0, job.total - job.done);
}

/** Whole percent done; a job without a total yet is at 0. */
export function percentDone(job: Pick<Job, "done" | "total">): number {
	return job.total === 0 ? 0 : Math.min(100, Math.round((job.done / job.total) * 100));
}

/** Least work and time seen before guessing when a job ends, so an early burst does not mislead. */
const ESTIMATE_AFTER_ITEMS = 2;
const ESTIMATE_AFTER_MS: DurationMs = 3000;

/** About how long a running job has left at its pace so far; `null` while too early to tell. */
export function timeLeft(job: Job, now: EpochMs): DurationMs | null {
	const doneHere = job.done - job.doneAtStart;
	const ranFor = now - job.startedAt;
	if (doneHere < ESTIMATE_AFTER_ITEMS || ranFor < ESTIMATE_AFTER_MS || job.total === 0) {
		return null;
	}
	return (remainingItems(job) * ranFor) / doneHere;
}

/** How long a job ran, or has been running. */
export function elapsed(job: Job, now: EpochMs): DurationMs {
	return (job.finishedAt ?? now) - job.startedAt;
}

/** One pill in the status bar: running syncs are summed into one, so the bar stays short. */
export interface StatusEntry {
	key: string;
	label: string;
	done: number;
	total: number;
	failed: number;
	/** Ended in the last few seconds: shown as done, then gone. */
	finished: boolean;
	/** The ended job's own words, said instead of the label and count. */
	outcome?: string;
}

const RUNNING_LABEL: Record<JobKind, string> = {
	sync: "Syncing",
	backup: "Backing up",
	restore: "Restoring songs",
	analysis: "Analyzing BPM & key",
	analysisSave: "Saving to files",
	songFetch: "Downloading songs",
	waveformUpload: "Uploading waveforms",
	waveformDownload: "Downloading waveforms",
	scan: "Reading the music folder",
	usbExport: "Exporting",
};

const FINISHED_LABEL: Record<JobKind, string> = {
	sync: "Synced",
	backup: "Backed up",
	restore: "Songs restored",
	analysis: "Analyzed",
	analysisSave: "Saved to files",
	songFetch: "Downloaded songs",
	waveformUpload: "Uploaded waveforms",
	waveformDownload: "Downloaded waveforms",
	scan: "Music folder read",
	usbExport: "Exported",
};

/** The status bar's pills: the running jobs, then those that just ended. */
export function statusEntries(state: JobsState, now: EpochMs): StatusEntry[] {
	const entries: StatusEntry[] = [];
	const syncs = [...state.running.values()].filter((j) => j.kind === "sync");
	if (syncs.length > 0) {
		entries.push({
			key: "sync",
			label: RUNNING_LABEL.sync,
			done: syncs.reduce((n, j) => n + j.done, 0),
			total: syncs.reduce((n, j) => n + j.total, 0),
			failed: syncs.reduce((n, j) => n + j.failed, 0),
			finished: false,
		});
	}
	for (const job of state.running.values()) {
		if (job.kind !== "sync") {
			entries.push({
				key: job.id,
				label: RUNNING_LABEL[job.kind],
				done: job.done,
				total: job.total,
				failed: job.failed,
				finished: false,
			});
		}
	}
	for (const job of state.finished) {
		if (job.finishedAt !== null && now - job.finishedAt < FINISHED_SHOWN_MS) {
			entries.push({
				key: `${job.id}@${job.finishedAt}`,
				label: FINISHED_LABEL[job.kind],
				done: job.done,
				total: job.total,
				failed: job.failed,
				finished: true,
				...(job.outcome && { outcome: job.outcome.pill }),
			});
		}
	}
	return entries;
}

/** What the status bar has room for: one pill, and how many more jobs the card holds. */
export interface StatusSummary {
	shown: StatusEntry;
	/** Other running jobs, or while none runs, other jobs that just ended. */
	more: number;
}

/** The pill to show (a running job before one that ended) and how many others there are. */
export function statusSummary(entries: readonly StatusEntry[]): StatusSummary | null {
	const [shown] = entries;
	if (shown === undefined) {
		return null;
	}
	const alike = entries.filter((entry) => entry.finished === shown.finished).length;
	return { shown, more: alike - 1 };
}

/** "1 song", "12 songs". */
function counted(n: number, one: string): string {
	return `${n.toLocaleString()} ${one}${n === 1 ? "" : "s"}`;
}

/** Songs a read of the music folder found that were not in the list before, and songs it no longer found. */
export interface SongChange {
	added: number;
	gone: number;
}

/** What a read of the music folder did: `change` is null when there was no list to compare with. */
export function scanOutcome(songs: number, change: SongChange | null): JobOutcome {
	const total = `${counted(songs, "song")} in all`;
	if (change === null) {
		return { pill: `Music folder read: ${counted(songs, "song")}`, detail: total };
	}
	const parts = [
		change.added > 0 && `${counted(change.added, "new song")}`,
		change.gone > 0 && `${counted(change.gone, "song")} gone`,
	].filter((part): part is string => part !== false);
	const found = parts.length > 0 ? parts.join(", ") : "nothing added or removed";
	return { pill: `Music folder read: ${found}`, detail: `${found}, ${total}` };
}

/** What an export to a drive did, in the counts its report gives. */
export function exportOutcome(
	drive: string,
	report: { copied: number; alreadyThere: number; playlists: number; failed: readonly unknown[] },
): JobOutcome & { failed: number } {
	const failed = report.failed.length;
	const copied = report.copied > 0 ? `${counted(report.copied, "song")} copied` : "no new songs";
	const failures = failed > 0 ? `, ${failed.toLocaleString()} failed` : "";
	return {
		pill: `Exported to ${drive}: ${copied}${failures}`,
		detail: `${copied}, ${report.alreadyThere.toLocaleString()} already there, ${counted(report.playlists, "playlist")}${failures}`,
		failed,
	};
}

/** An export to a drive that stopped with an error. */
export function exportFailure(drive: string, error: string): JobOutcome & { failed: number } {
	return { pill: `Export to ${drive} failed`, detail: error, failed: 1 };
}
