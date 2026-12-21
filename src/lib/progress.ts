import { countOf, duration } from "#/lib/format.ts";
import { baseName } from "#/lib/fs-path.ts";
import type { DurationMs, Job, JobKind } from "#/lib/jobs.ts";

/** How far some work is: items done of a total, and the one it is on. A total of 0 is not counted yet. */
export interface Progressing {
	done: number;
	total: number;
	current?: string | null | undefined;
}

/** A job, as the status bar and the jobs card follow it, told from plain progress. */
export function isJob(of: Job | Progressing): of is Job {
	return "kind" in of && "startedAt" in of;
}

/** What one of a job's items is. */
const JOB_ITEM: Record<JobKind, string> = {
	sync: "file",
	backup: "file",
	restore: "song",
	analysis: "song",
	analysisSave: "song",
	songFetch: "song",
	waveformUpload: "waveform",
	waveformDownload: "waveform",
	scan: "file",
	usbExport: "song",
};

/** "1 song", "12 files": a job's items, counted. */
export function jobItems(kind: JobKind, n: number): string {
	return countOf(n, JOB_ITEM[kind]);
}

/** "3 of 12", or for a job "3 of 12 songs". */
export function progressCount(done: number, total: number, kind?: JobKind): string {
	const of = kind === undefined ? total.toLocaleString() : jobItems(kind, total);
	return `${done.toLocaleString()} of ${of}`;
}

/** A job's item as a line shows it: a path without its folders, keeping a "Backing up" before it. */
export function itemName(name: string): string {
	const backingUp = "Backing up ";
	return name.startsWith(backingUp)
		? `${backingUp}${baseName(name.slice(backingUp.length))}`
		: baseName(name);
}

/** "About 2m 05s to go", or that it is too early to tell. */
export function timeLeftText(left: DurationMs | null): string {
	return left === null ? "Working out the time left…" : `About ${duration(left / 1000)} to go`;
}
