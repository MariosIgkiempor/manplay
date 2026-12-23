import { describe, expect, it } from "vitest";
import type { Activity, RunFile, SyncRun } from "#/lib/api.ts";
import {
	activityEntries,
	gatherIdle,
	type HistoryEntry,
	runCounts,
	runDirection,
	runFailures,
	runFileRow,
	syncEntries,
} from "#/lib/history.ts";
import type { Detail } from "#/lib/moments.ts";
import type { OpCount } from "#/lib/ops.ts";

const DAY = 24 * 60 * 60;

const RUN: SyncRun = {
	id: 1,
	batch: 0,
	targetId: 1,
	tailnet: "me@example.com",
	machine: "studio-nas",
	path: ["music", "DJ Library"],
	startedAt: 0,
	finishedAt: 10,
	uploaded: 0,
	skipped: 0,
	deleted: 0,
	failed: 0,
	firstError: null,
	errors: [],
};

const entryOf = (run: Partial<SyncRun> = {}): HistoryEntry => {
	const [entry] = syncEntries([{ ...RUN, ...run }]);
	if (entry === undefined) {
		throw new Error("one run is one entry");
	}
	return entry;
};

const file = (kind: RunFile["kind"], change: Partial<RunFile> = {}): RunFile => ({
	n: 0,
	kind,
	path: "Bicep/Isles/Glue.mp3",
	from: null,
	size: null,
	error: null,
	...change,
});

describe("runCounts", () => {
	it.each<{
		name: string;
		run: Partial<SyncRun>;
		files: RunFile[] | undefined;
		counts: OpCount[];
		touched?: number;
		idle?: boolean;
	}>([
		{
			name: "an upload and a move are told apart by the files",
			run: { uploaded: 2, skipped: 101, failed: 2 },
			files: [
				file("upload"),
				file("move", { from: "Glue.mp3" }),
				file("upload", { error: "timed out" }),
				file("upload", { error: "timed out" }),
			],
			counts: [
				{ op: "upload", n: 1 },
				{ op: "move", n: 1 },
				{ op: "fail", n: 2 },
				{ op: "skip", n: 101 },
			],
		},
		{
			name: "a run that only brought songs in did something, though it recorded none",
			run: {},
			files: [file("update")],
			counts: [{ op: "download", n: 1 }],
		},
		{
			name: "failures that no file stands for are counted too",
			run: { failed: 3 },
			files: [file("upload", { error: "timed out" })],
			counts: [{ op: "fail", n: 3 }],
		},
		{
			name: "until the files are read, what was sent, moved or merged is one number",
			run: { uploaded: 3, deleted: 1 },
			files: undefined,
			counts: [{ op: "remove", n: 1 }],
			touched: 3,
		},
		{
			name: "a run whose files are not read yet is not called idle",
			run: {},
			files: undefined,
			counts: [],
		},
		{ name: "a run with nothing at all did nothing", run: {}, files: [], counts: [], idle: true },
		{
			name: "one that failed before it touched a file did not do nothing",
			run: { errors: ["studio-nas is out of reach"] },
			files: [],
			counts: [{ op: "fail", n: 1 }],
		},
		{
			name: "one whose files are forgotten keeps what was recorded",
			run: { uploaded: 41, deleted: 2, finishedAt: -100 * DAY },
			files: [],
			counts: [{ op: "remove", n: 2 }],
			touched: 41,
		},
		{
			name: "one with nothing recorded and its files forgotten is not called idle",
			run: { finishedAt: -100 * DAY },
			files: [],
			counts: [],
		},
	])("$name", ({ run, files, counts, touched = 0, idle = false }) => {
		expect(runCounts(entryOf(run), files, 20)).toEqual({ counts, touched, idle });
	});
});

describe("runDirection", () => {
	it.each<[string, RunFile[], ReturnType<typeof runDirection>]>([
		["no files", [], "out"],
		["only sent", [file("upload"), file("delete")], "out"],
		["only brought in", [file("update")], "in"],
		["both", [file("update"), file("upload")], "both"],
		["merged goes to both", [file("merge")], "both"],
	])("%s", (_name, files, direction) => {
		expect(runDirection(entryOf(), files)).toBe(direction);
	});
});

describe("runFileRow", () => {
	const folder: Detail = { kind: "folder", path: ["Bicep", "Isles"] };
	it.each<[string, RunFile, op: string, Detail[]]>([
		["an upload", file("upload"), "upload", [folder]],
		["a file at the top has no folder to say", file("upload", { path: "Glue.mp3" }), "upload", []],
		[
			"a file moved to another folder",
			file("move", { from: "Unsorted/Glue.mp3" }),
			"move",
			[
				{
					kind: "moved",
					change: { type: "folder", was: ["Unsorted"], now: ["Bicep", "Isles"] },
				},
			],
		],
		[
			"a file renamed where it is",
			file("move", { from: "Bicep/Isles/glue.mp3" }),
			"move",
			[folder, { kind: "moved", change: { type: "fileName", was: "glue.mp3", now: "Glue.mp3" } }],
		],
		["one that failed", file("delete", { error: "timed out" }), "fail", [folder]],
	])("%s", (_name, one, op, details) => {
		expect(runFileRow(one)).toMatchObject({ op, details });
	});
});

describe("runFailures", () => {
	it("says once what both the file and the run's own list say", () => {
		const failures = runFailures(
			["Bicep/Isles/Glue.mp3: timed out", "Opal.mp3: timed out", "out of reach"],
			[file("upload", { error: "timed out" }), file("upload")],
		);
		expect(failures).toEqual([
			{ path: ["Bicep", "Isles", "Glue.mp3"], reason: "timed out", undone: "Not uploaded" },
			{ path: ["Opal.mp3"], reason: "timed out" },
			{ path: [], reason: "out of reach" },
		]);
	});
});

describe("gatherIdle", () => {
	it.each<[string, idle: boolean[], groups: number[]]>([
		["runs in a row that did nothing are one", [true, true, true], [3]],
		["one alone stays a run", [true], [1]],
		["they break at a run that did something", [true, true, false, true], [2, 1, 1]],
	])("%s", (_name, idle, groups) => {
		const entries = idle.map((_, id) => entryOf({ id }));
		const gathered = gatherIdle(entries, (entry) => idle[entry.id] ?? false);
		expect(gathered.map((g) => (g.kind === "idle" ? g.entries.length : 1))).toEqual(groups);
	});
});

describe("activityEntries", () => {
	const RUN_OF: Activity = {
		id: 1,
		source: "import:1",
		startedAt: 0,
		finishedAt: 1,
		ok: 12,
		skipped: 1,
		failed: 0,
		errors: [],
		items: ["Lena — Paper Lanterns"],
	};
	const place = { kind: "folder", name: "Downloads" } as const;

	it.each<[string[], about: string | null]>([
		[["Lena — Paper Lanterns"], "Lena — Paper Lanterns"],
		[["Lena — Paper Lanterns", "Bicep — Isles"], "2 albums"],
		[[], null],
	])("an import of %j is about %s", (items, about) => {
		expect(activityEntries([{ ...RUN_OF, items }], "import", place)).toMatchObject([
			{ about, flow: "in", place, recorded: { touched: 0 } },
		]);
	});

	it.each([
		["import", "download"],
		["rekordbox", "upload"],
	] as const)("counts what a %s run did by op", (kind, op) => {
		const [entry] = activityEntries([RUN_OF], kind, place);
		expect(entry && runCounts(entry, undefined, 2).counts).toEqual([
			{ op, n: 12 },
			{ op: "skip", n: 1 },
		]);
	});

	it("names an album and its artist apart", () => {
		const [entry] = activityEntries([RUN_OF], "import", place);
		expect(entry?.content).toMatchObject({
			kind: "items",
			rows: [{ subject: { kind: "album", title: "Paper Lanterns", artist: "Lena" } }],
		});
	});
});
