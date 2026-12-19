import { describe, expect, it, vi } from "vitest";
import type { AsideFolder, RestoreCounts, RestoreState } from "#/lib/api.ts";

const invoke = vi.fn();
vi.mock("@tauri-apps/api/core", () => ({ invoke, convertFileSrc: (p: string) => p }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn() }));

const {
	backupStatusSchema,
	restoreContentsSchema,
	restoreSchema,
	restoreStateSchema,
	restoreViewSchema,
	startedRestoreSchema,
	startRestore,
} = await import("#/lib/api.ts");
const { asideName, copyLabel, countsParts, findAside, restoreStanding } = await import(
	"#/lib/restore-status.ts"
);

const NO_COUNTS: RestoreCounts = {
	downloaded: 0,
	alreadyHere: 0,
	replaced: 0,
	failed: 0,
	errors: [],
	missing: 0,
};

const DOWNLOADING = {
	kind: "downloading",
	done: 2,
	total: 5,
	failed: 1,
	resumed: 1,
	current: "a/b.mp3",
} as const;

const FAILED = {
	kind: "failed",
	at: "databaseCopy",
	error: "gone",
	triesAgain: true,
} as const;

/** What `the_window_reads_and_writes_these_shapes` in `backup/restore/tests.rs` sends. */
describe("the restore schemas", () => {
	it.each<[string, unknown, boolean]>([
		["no restore", { kind: "none" }, true],
		["reading", { kind: "listing" }, true],
		["downloading", DOWNLOADING, true],
		["waiting", { kind: "waitingForRestart", counts: NO_COUNTS }, true],
		["stopped", FAILED, true],
		["stopped at a step it does not know", { ...FAILED, at: "packing" }, false],
		["stopped without saying whether it goes on", { ...FAILED, triesAgain: undefined }, false],
		["waiting without its counts", { kind: "waitingForRestart" }, false],
		["part of a song", { ...DOWNLOADING, done: 1.5 }, false],
		["a state it does not know", { kind: "paused" }, false],
	])("state: %s", (_name, state, ok) => {
		expect(restoreStateSchema.safeParse(state).success).toBe(ok);
	});

	it.each<[string, unknown, boolean]>([
		["a song", { kind: "song", targetId: 2, folder: "2026-12-17", path: ["a", "b.mp3"] }, true],
		["a library", { kind: "library", targetId: 2, copy: "x.db.gz", root: "/m" }, true],
		["a song without a place", { kind: "song", targetId: 2, folder: "x", path: [] }, false],
		["a library without a folder", { kind: "library", targetId: 2, copy: "x", root: "" }, false],
		["a library without a copy", { kind: "library", targetId: 2, copy: "", root: "/m" }, false],
	])("what to restore: %s", (_name, what, ok) => {
		expect(restoreSchema.safeParse(what).success).toBe(ok);
	});

	it.each<[string, unknown, boolean]>([
		["a song back", { kind: "songBack", replaced: true }, true],
		["a song that was there", { kind: "songAlreadyThere" }, true],
		["a library begun", { kind: "library" }, true],
		["a song back, not how", { kind: "songBack" }, false],
	])("what it did: %s", (_name, started, ok) => {
		expect(startedRestoreSchema.safeParse(started).success).toBe(ok);
	});

	it("takes what a Backup holds, and a Backup nobody is named on", () => {
		const contents = {
			owner: { kind: "anotherDevice", deviceName: "old-macbook" },
			copies: [{ name: "2026-12-17T101500Z.db.gz", at: 1_797_502_500, size: 12 }],
			aside: [{ folder: "2026-12-17", path: ["a", "b.mp3"], size: 3, at: 1_797_508_800 }],
		};
		expect(restoreContentsSchema.parse(contents)).toEqual(contents);
		expect(
			restoreContentsSchema.safeParse({ owner: { kind: "unknown" }, copies: [], aside: [] })
				.success,
		).toBe(true);
	});

	it("takes the view while one goes on and after it", () => {
		const during = {
			state: DOWNLOADING,
			restore: { targetId: 2, copy: "x.db.gz", root: "/m" },
			restored: null,
			rejoin: null,
		};
		expect(restoreViewSchema.parse(during)).toEqual(during);
		const after = {
			state: { kind: "none" },
			restore: null,
			restored: { targetId: 2, copyAt: 1, restoredAt: 2, counts: NO_COUNTS },
			rejoin: { name: null, targetId: null },
		};
		expect(restoreViewSchema.parse(after)).toEqual(after);
	});

	it("takes a Backup whose key is missing", () => {
		expect(backupStatusSchema.safeParse({ kind: "needsCredentials" }).success).toBe(true);
	});

	it("never sends what the backend would not take", async () => {
		await expect(
			startRestore({ kind: "song", targetId: 2, folder: "2026-12-17" as AsideFolder, path: [] }),
		).rejects.toThrow();
		expect(invoke).not.toHaveBeenCalled();
	});
});

describe("how a restore is going", () => {
	it.each<[RestoreState, string | undefined, string | undefined]>([
		[{ kind: "none" }, undefined, undefined],
		[{ kind: "listing" }, "busy", "Reading the Backup…"],
		[DOWNLOADING, "busy", "2 of 5 songs"],
		[{ kind: "waitingForRestart", counts: NO_COUNTS }, "ok", "Restart to finish"],
		[FAILED, "warning", "The copy of your library could not be used"],
	])("%o", (state, tone, title) => {
		const standing = restoreStanding(state);
		expect(standing?.tone).toBe(tone);
		expect(standing?.title).toBe(title);
	});

	it("says what went on from, and whether it goes on by itself", () => {
		expect(restoreStanding(DOWNLOADING)?.detail).toContain("Going on from 1 song that came before");
		expect(restoreStanding({ ...DOWNLOADING, resumed: 0 })?.detail).not.toContain("Going on from");
		expect(restoreStanding(FAILED)?.detail).toBe("Gone. Tried again every minute.");
		expect(restoreStanding({ ...FAILED, triesAgain: false })?.detail).toBe(
			"Gone. Your library is as it was.",
		);
	});

	it.each<[string, Partial<RestoreCounts>, string[]]>([
		["nothing", {}, []],
		["all of it", { downloaded: 1204 }, ["1,204 downloaded"]],
		[
			"a bit of each",
			{ downloaded: 3, alreadyHere: 2, replaced: 1, failed: 1, missing: 4 },
			[
				"3 downloaded",
				"2 here already",
				"1 did not come",
				"4 not on the Backup",
				"1 other file moved to the Trash",
			],
		],
	])("counts %s", (_name, counts, parts) => {
		expect(countsParts({ ...NO_COUNTS, ...counts }, "done")).toEqual(parts);
	});

	it("says replaced files go to the Trash at the restart while the songs still wait", () => {
		expect(countsParts({ ...NO_COUNTS, replaced: 2 }, "atRestart")).toEqual([
			"2 other files go to the Trash at the restart",
		]);
	});
});

describe("what a Backup holds", () => {
	it("names a copy by its local day and time", () => {
		const now = new Date(2026, 11, 18, 12, 0).getTime();
		const at = (day: number, hour: number) => new Date(2026, 11, day, hour, 20).getTime() / 1000;
		expect(copyLabel(at(18, 9), now)).toBe("Today, 2 hours ago");
		expect(copyLabel(at(17, 11), now)).toMatch(/^Yesterday, 11[:.]20/);
		expect(copyLabel(at(2, 11), now)).toMatch(/2/);
	});

	const ASIDE = [["Halden", "Fjordlight", "07 Distant Tide.flac"], ["Loose.mp3"]].map((path) => ({
		folder: "2026-12-17" as AsideFolder,
		path,
		size: 1,
		at: 1,
	}));

	it("names a song by its file and folders", () => {
		expect(ASIDE.map(asideName)).toEqual([
			{ file: "07 Distant Tide.flac", folder: "Halden / Fjordlight" },
			{ file: "Loose.mp3", folder: "" },
		]);
	});

	it.each([
		["", 2],
		["tide halden", 1],
		["TIDE", 1],
		["loose halden", 0],
	])("finds %j", (query, found) => {
		expect(findAside(ASIDE, query)).toHaveLength(found);
	});
});
