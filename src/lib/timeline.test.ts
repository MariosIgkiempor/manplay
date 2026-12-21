import { describe, expect, it } from "vitest";
import { activityEntries, syncEntries } from "#/lib/history.ts";
import { groupByDay, statOp } from "#/lib/timeline.ts";

describe("groupByDay", () => {
	it("puts each thing under the local day it happened on", () => {
		const now = new Date(2026, 11, 6, 15, 0).getTime();
		const today = new Date(2026, 11, 6, 9).getTime() / 1000;
		const yesterday = new Date(2026, 11, 5, 9).getTime() / 1000;
		const days = groupByDay([today, yesterday + 100, yesterday], (at) => at, now);
		expect(days.map((d) => [d.label, d.items.length])).toEqual([
			["Today", 1],
			["Yesterday", 2],
		]);
	});
});

describe("statOp", () => {
	const run = { id: 1, startedAt: 1, finishedAt: 2, skipped: 1, failed: 1, errors: [] };

	it("reads every count a sync run has", () => {
		const [entry] = syncEntries([
			{
				...run,
				batch: 0,
				targetId: 1,
				tailnet: "t",
				machine: "m",
				path: [],
				uploaded: 1,
				deleted: 1,
				firstError: null,
			},
		]);
		expect(entry?.stats.map((s) => [s.label, statOp(s, entry.source)])).toEqual([
			["uploaded", "upload"],
			["up to date", "skip"],
			["removed", "remove"],
			["failed", "fail"],
		]);
	});

	it.each([
		["import", "download"],
		["rekordbox", "upload"],
	] as const)("reads every count a %s run has", (source, done) => {
		const [entry] = activityEntries([{ ...run, source, ok: 1, items: [] }], source);
		expect(entry?.stats.map((s) => statOp(s, source))).toEqual([done, "skip", "fail"]);
	});
});
