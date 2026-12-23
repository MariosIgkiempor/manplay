import { describe, expect, it, vi } from "vitest";
import type { SyncRun } from "#/lib/api.ts";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(), convertFileSrc: (p: string) => p }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn() }));

const { backupProgressSchema, backupStatusChangeSchema, backupStatusSchema, backupViewSchema } =
	await import("#/lib/api.ts");
const { backupDays, backupRunCounts, backupStanding } = await import("#/lib/backup-status.ts");

/** A view as `backup_views` sends it (`backup::BackupView`). */
const VIEW = {
	targetId: 2,
	status: { kind: "held", removals: 31, differing: 2 },
	lastRun: {
		startedAt: 1_797_502_500,
		finishedAt: 1_797_502_560,
		outcome: { kind: "held", removals: 31, differing: 2 },
		uploaded: 4,
		moved: 1,
		replaced: 0,
		removed: 0,
		failed: 0,
		errors: [],
		foreign: 2,
		foreignSongs: 1,
		held: 0,
	},
	songsHeld: 1217,
	bytesHeld: 21_474_836_480,
	streamedNotIncluded: 3,
	databaseCheckedAt: 1_797_502_510,
	canTakeOver: false,
};

describe("the Backup schemas", () => {
	it("takes a view, before and after its first run", () => {
		expect(backupViewSchema.parse(VIEW)).toEqual(VIEW);
		const fresh = { ...VIEW, status: { kind: "notYet" }, lastRun: null, databaseCheckedAt: null };
		expect(backupViewSchema.parse(fresh)).toEqual(fresh);
	});

	it.each([
		["a state it does not know", { kind: "paused" }],
		["a hold without its counts", { kind: "held" }],
		["a hold without the files that differ", { kind: "held", removals: 31 }],
		["the hold as an earlier build said it", { kind: "heldForRemovals", count: 31 }],
		["a claim without the device", { kind: "claimedByAnotherDevice" }],
		["a flag in place of a state", true],
	])("refuses %s", (_name, status) => {
		expect(backupStatusSchema.safeParse(status).success).toBe(false);
	});

	it.each([
		["a run starting", { targetId: 2, phase: "started" }, true],
		["a run ending", { targetId: 2, phase: "ended", wrote: true, completed: true }, true],
		["an end that does not say how", { targetId: 2, phase: "ended" }, false],
		["the target's id alone", 2, false],
	])("status event: %s", (_name, payload, ok) => {
		expect(backupStatusChangeSchema.safeParse(payload).success).toBe(ok);
	});

	it.each([
		["a file being copied", { targetId: 2, done: 3, total: 9, failed: 0, current: "a.mp3" }, true],
		["no total", { targetId: 2, done: 3, failed: 0, current: "a.mp3" }, false],
	])("progress event: %s", (_name, payload, ok) => {
		expect(backupProgressSchema.safeParse(payload).success).toBe(ok);
	});
});

describe("backupStanding", () => {
	it.each([
		[{ kind: "notYet" }, "Not backed up yet", "none"],
		[{ kind: "running" }, "Backing up…", "none"],
		[{ kind: "upToDate" }, "Up to date", "none"],
		[{ kind: "incomplete", failed: 1 }, "1 file not copied", "none"],
		[{ kind: "unreachable", error: "timed out" }, "Can't be reached", "none"],
		[{ kind: "failed", error: "no library folder" }, "Could not run", "none"],
		[{ kind: "held", removals: 31, differing: 0 }, "31 removals wait for you", "letThrough"],
		[{ kind: "held", removals: 0, differing: 1 }, "1 file differs from your songs", "letThrough"],
		[{ kind: "held", removals: 0, differing: 3 }, "3 files differ from your songs", "letThrough"],
		[
			{ kind: "held", removals: 31, differing: 2 },
			"31 removals and 2 files wait for you",
			"letThrough",
		],
		[
			{ kind: "claimedByAnotherDevice", deviceName: "Studio Mac" },
			"Studio Mac backs up here",
			"anotherFolder",
		],
		[{ kind: "holdsSharedLibrary" }, "Holds a shared library", "anotherFolder"],
	])("%o", (status, title, need) => {
		expect(backupStanding(backupStatusSchema.parse(status))).toMatchObject({ title, need });
	});
});

describe("backupRunCounts", () => {
	it.each([
		["nothing", { uploaded: 0, moved: 0, replaced: 0, removed: 0 }, []],
		[
			"some of each",
			{ uploaded: 1200, moved: 2, replaced: 1, removed: 3 },
			[
				{ op: "upload", n: 1200 },
				{ op: "replace", n: 1 },
				{ op: "move", n: 2 },
				{ op: "remove", n: 3 },
			],
		],
	])("%s", (_name, run, want) => {
		expect(backupRunCounts(run)).toEqual(want);
	});
});

describe("backupDays", () => {
	const NOW = new Date(2026, 11, 19, 15, 0).getTime();
	const daysAgo = (days: number, hour = 12) => new Date(2026, 11, 19 - days, hour).getTime() / 1000;
	const run = (targetId: number, finishedAt: number, counts: Partial<SyncRun> = {}): SyncRun => ({
		id: finishedAt,
		targetId,
		tailnet: "r2:1",
		machine: "bucket",
		path: [],
		startedAt: finishedAt - 60,
		finishedAt,
		uploaded: 0,
		skipped: 0,
		failed: 0,
		deleted: 0,
		firstError: null,
		errors: [],
		batch: finishedAt,
		...counts,
	});

	it("adds up each day's files for the one Backup, the oldest day first", () => {
		const days = backupDays(
			[
				run(2, daysAgo(0, 9), { uploaded: 3 }),
				run(2, daysAgo(0, 14), { uploaded: 1, deleted: 2 }),
				run(2, daysAgo(9), { uploaded: 77, failed: 1 }),
				run(5, daysAgo(0), { uploaded: 40 }),
			],
			2,
			{ complete: true, nowMs: NOW },
		);
		expect(days).toHaveLength(30);
		expect(days[29]).toMatchObject({ files: 6, failed: false, known: true });
		expect(days[20]).toMatchObject({ files: 77, failed: true, known: true });
		expect(days[0]).toMatchObject({ files: 0, known: true });
	});

	it("knows nothing of the days before the oldest run of a history cut short", () => {
		const days = backupDays([run(5, daysAgo(3)), run(2, daysAgo(1), { uploaded: 2 })], 2, {
			complete: false,
			nowMs: NOW,
		});
		expect(days.slice(0, 26).every((d) => !d.known)).toBe(true);
		expect(days.slice(26).every((d) => d.known)).toBe(true);
	});
});
