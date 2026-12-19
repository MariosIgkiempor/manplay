/**
 * Background work the app runs on its own (syncs, analysis, downloads), as the status bar and the
 * jobs card show it: how far each job is, what it is on, what it went past, and the jobs that
 * ended this session.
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
	| "waveformDownload";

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

/** A job and what it did so far. */
export interface Job extends JobReport {
	startedAt: EpochMs;
	/** `done` at the first report, so the pace counts only what this run did. */
	doneAtStart: number;
	updatedAt: EpochMs;
	finishedAt: EpochMs | null;
	/** Items gone past, newest first; at most `RECENT_KEPT`. */
	recent: readonly JobItem[];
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

/** Ends a running job and keeps it among the finished; a job not running is left alone. */
export function finishJob(state: JobsState, id: JobId, now: EpochMs): JobsState {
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
