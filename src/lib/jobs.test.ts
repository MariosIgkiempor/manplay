import { describe, expect, it } from "vitest";
import {
	applyReport,
	backupJobId,
	clearFinished,
	dropJob,
	exportFailure,
	exportOutcome,
	FINISHED_KEPT,
	FINISHED_SHOWN_MS,
	finishJob,
	finishKinds,
	type JobReport,
	type JobsState,
	jobId,
	NO_JOBS,
	percentDone,
	scanOutcome,
	statusEntries,
	statusSummary,
	syncJobId,
	timeLeft,
} from "#/lib/jobs.ts";

function syncReport(
	targetId: number,
	done: number,
	total: number,
	current: string | null,
): JobReport {
	return {
		id: syncJobId(targetId),
		kind: "sync",
		title: `Sync ${targetId}`,
		done,
		total,
		failed: 0,
		current,
	};
}

function run(reports: readonly (readonly [JobReport, number])[]): JobsState {
	return reports.reduce((state, [report, at]) => applyReport(state, report, at), NO_JOBS);
}

describe("applyReport", () => {
	it("starts a job at its first report", () => {
		const job = run([[syncReport(1, 2, 10, "a.mp3"), 1000]]).running.get(syncJobId(1));
		expect(job).toMatchObject({
			done: 2,
			doneAtStart: 2,
			startedAt: 1000,
			current: "a.mp3",
			recent: [],
		});
	});

	it("lists the items gone past, newest first, once each", () => {
		const job = run([
			[syncReport(1, 0, 3, "a.mp3"), 0],
			[syncReport(1, 0, 3, "a.mp3"), 10],
			[syncReport(1, 1, 3, "b.mp3"), 20],
			[syncReport(1, 2, 3, "c.mp3"), 30],
		]).running.get(syncJobId(1));
		expect(job?.recent.map((item) => item.name)).toEqual(["b.mp3", "a.mp3"]);
		expect(job?.current).toBe("c.mp3");
	});

	it.each([
		["an empty name", ""],
		["no name", null],
	])("takes %s as between items", (_name, current) => {
		const job = run([[syncReport(1, 0, 3, current), 0]]).running.get(syncJobId(1));
		expect(job?.current).toBeNull();
	});
});

describe("finishJob", () => {
	it("moves the job to the finished, with its last item gone past", () => {
		const state = finishJob(run([[syncReport(1, 2, 3, "c.mp3"), 0]]), syncJobId(1), 5000);
		expect(state.running.size).toBe(0);
		expect(state.finished[0]).toMatchObject({ done: 3, finishedAt: 5000, current: null });
		expect(state.finished[0]?.recent[0]?.name).toBe("c.mp3");
	});

	it("leaves a job that is not running alone", () => {
		expect(finishJob(NO_JOBS, syncJobId(9), 0)).toBe(NO_JOBS);
	});

	it("keeps only the latest finished jobs", () => {
		let state = NO_JOBS;
		for (let i = 0; i < FINISHED_KEPT + 3; i += 1) {
			state = finishJob(applyReport(state, syncReport(i, 0, 1, null), i), syncJobId(i), i);
		}
		expect(state.finished).toHaveLength(FINISHED_KEPT);
		expect(state.finished[0]?.id).toBe(syncJobId(FINISHED_KEPT + 2));
		expect(clearFinished(state).finished).toEqual([]);
	});
});

describe("dropJob", () => {
	it("forgets a run that stopped before its end, so it is not among the finished", () => {
		const started = run([
			[{ ...syncReport(1, 2, 3, "a.mp3"), id: backupJobId(1), kind: "backup" }, 0],
			[syncReport(1, 0, 3, null), 0],
		]);
		const state = dropJob(started, backupJobId(1));
		expect([...state.running.keys()]).toEqual([syncJobId(1)]);
		expect(state.finished).toEqual([]);
	});

	it("leaves the state as it is for a job that is not running", () => {
		expect(dropJob(NO_JOBS, backupJobId(9))).toBe(NO_JOBS);
	});
});

describe("finishKinds", () => {
	it("ends the other jobs of the kinds, keeping the one named", () => {
		const analysing: JobReport = {
			...syncReport(0, 9, 9, null),
			id: jobId("analysis"),
			kind: "analysis",
		};
		const saving: JobReport = {
			...analysing,
			id: jobId("analysisSave"),
			kind: "analysisSave",
			done: 0,
		};
		const state = finishKinds(
			run([
				[analysing, 0],
				[saving, 10],
				[syncReport(1, 0, 3, null), 10],
			]),
			["analysis", "analysisSave"],
			20,
			jobId("analysisSave"),
		);
		expect([...state.running.keys()].sort()).toEqual([jobId("analysisSave"), syncJobId(1)].sort());
		expect(state.finished.map((j) => j.id)).toEqual([jobId("analysis")]);
	});
});

describe("timeLeft", () => {
	it.each([
		[
			"too few items done",
			[syncReport(1, 0, 10, null), 0],
			[syncReport(1, 1, 10, null), 10_000],
			10_000,
			null,
		],
		["too soon", [syncReport(1, 0, 10, null), 0], [syncReport(1, 5, 10, null), 1000], 1000, null],
		[
			"the pace so far",
			[syncReport(1, 0, 10, null), 0],
			[syncReport(1, 5, 10, null), 10_000],
			10_000,
			10_000,
		],
		[
			"only this run's pace",
			[syncReport(1, 4, 10, null), 0],
			[syncReport(1, 7, 10, null), 6000],
			6000,
			6000,
		],
	] as const)("goes by %s", (_name, first, second, now, expected) => {
		const job = run([first, second]).running.get(syncJobId(1));
		expect(job && timeLeft(job, now)).toBe(expected);
	});
});

describe("percentDone", () => {
	it.each([
		[0, 0, 0],
		[1, 3, 33],
		[3, 3, 100],
		[5, 3, 100],
	])("is %i of %i as %i%%", (done, total, expected) => {
		expect(percentDone({ done, total })).toBe(expected);
	});
});

describe("statusEntries", () => {
	it("shows a Backup's run apart from a sync to the same destination", () => {
		const state = run([
			[syncReport(1, 1, 4, null), 0],
			[{ ...syncReport(1, 2, 6, null), id: backupJobId(1), kind: "backup" }, 0],
		]);
		expect(statusEntries(state, 0).map((entry) => [entry.label, entry.done, entry.total])).toEqual([
			["Syncing", 1, 4],
			["Backing up", 2, 6],
		]);
	});

	it("sums running syncs into one pill", () => {
		const state = run([
			[syncReport(1, 1, 4, null), 0],
			[syncReport(2, 2, 6, null), 0],
		]);
		expect(statusEntries(state, 0)).toEqual([
			{ key: "sync", label: "Syncing", done: 3, total: 10, failed: 0, finished: false },
		]);
	});

	it.each([
		["shows a job that just ended", FINISHED_SHOWN_MS - 1, 1],
		["drops it after its time", FINISHED_SHOWN_MS, 0],
	])("%s", (_name, after, count) => {
		const state = finishJob(run([[syncReport(1, 3, 4, null), 0]]), syncJobId(1), 1000);
		const finished = statusEntries(state, 1000 + after).filter((e) => e.finished);
		expect(finished).toHaveLength(count);
	});
});

describe("statusSummary", () => {
	const entry = (key: string, finished: boolean) => ({
		key,
		label: key,
		done: 0,
		total: 1,
		failed: 0,
		finished,
	});
	it.each([
		["nothing", [], null],
		["one running job", [entry("a", false)], { key: "a", more: 0 }],
		[
			"several running, one ended",
			[entry("a", false), entry("b", false), entry("c", true)],
			{ key: "a", more: 1 },
		],
		["only ended jobs", [entry("c", true), entry("d", true)], { key: "c", more: 1 }],
	])("shows %s", (_name, entries, expected) => {
		const summary = statusSummary(entries);
		expect(summary && { key: summary.shown.key, more: summary.more }).toEqual(expected);
	});
});

describe("a job that ends with its own words", () => {
	const scanning: JobReport = {
		id: jobId("scan"),
		kind: "scan",
		title: "Your music folder",
		done: 0,
		total: 0,
		failed: 0,
		current: null,
	};

	it("shows them in the status bar instead of a count", () => {
		const state = finishJob(run([[scanning, 0]]), jobId("scan"), 500, {
			...scanOutcome(114, { added: 2, gone: 1 }),
			failed: 0,
		});
		const [entry] = statusEntries(state, 600);
		expect(entry?.outcome).toBe("Music folder read: 2 new songs, 1 song gone");
		expect(state.finished[0]?.outcome?.detail).toBe("2 new songs, 1 song gone, 114 songs in all");
	});

	it.each([
		["nothing changed", { added: 0, gone: 0 }, "Music folder read: nothing added or removed"],
		["no list to compare with", null, "Music folder read: 114 songs"],
	])("says when %s", (_name, change, pill) => {
		expect(scanOutcome(114, change).pill).toBe(pill);
	});

	it("counts an export's failures as the job's", () => {
		const report = { copied: 6, alreadyThere: 36, playlists: 4, failed: [{}, {}] };
		const outcome = exportOutcome("DJ STICK", report);
		expect(outcome).toEqual({
			pill: "Exported to DJ STICK: 6 songs copied, 2 failed",
			detail: "6 songs copied, 36 already there, 4 playlists, 2 failed",
			failed: 2,
		});
		const exporting: JobReport = { ...scanning, id: jobId("usbExport"), kind: "usbExport" };
		const state = finishJob(run([[exporting, 0]]), jobId("usbExport"), 500, outcome);
		expect(state.finished[0]?.failed).toBe(2);
	});

	it("reads as failed when an export stops with an error", () => {
		expect(exportFailure("DJ STICK", "The drive was unplugged")).toEqual({
			pill: "Export to DJ STICK failed",
			detail: "The drive was unplugged",
			failed: 1,
		});
	});
});
