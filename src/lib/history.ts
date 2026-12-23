import type { Activity, RunFile, SyncRun } from "#/lib/api.ts";
import { type Failure, folderDetail, folderPath, readFailure } from "#/lib/failures.ts";
import { countOf } from "#/lib/format.ts";
import type { ChangeRow, Detail, Direction, Place, Subject } from "#/lib/moments.ts";
import { type Op, type OpCount, sumOps } from "#/lib/ops.ts";
import type { FolderPath } from "#/lib/value-change.ts";

/** What kind of run an activity row is: an import folder's, or the rekordbox file's. */
export type ActivityKind = "import" | "rekordbox";

/** What was written down about a run when it ended. */
interface Recorded {
	counts: readonly OpCount[];
	/**
	 * Files that were sent, moved or merged, written down as one number: only the run's own files
	 * say which was which.
	 */
	touched: number;
}

/** A past run of a sync, an import or a rekordbox export. */
export interface HistoryEntry {
	key: string;
	/** Where the run was recorded, and its id there. */
	scope: "sync" | "activity";
	id: number;
	/** Unix seconds. */
	startedAt: number;
	finishedAt: number;
	place: Place;
	/** Whether songs came in to this device from the place, or went out to it. */
	flow: "in" | "out";
	/** What an import brought in, where the count alone does not say: "Paper Lanterns". */
	about: string | null;
	recorded: Recorded;
	errors: readonly string[];
	content: /** A sync's files are read on their own (`syncRunFiles`), once the run is on screen. */
	{ kind: "files" } | { kind: "items"; rows: readonly ChangeRow[] };
}

function targetPlace({ tailnet, machine, path }: SyncRun): Place {
	const where = tailnet.startsWith("r2:") ? `R2 · ${machine}` : machine;
	return { kind: "server", name: path.at(-1) ?? machine, full: [where, ...path].join(" / ") };
}

/** A run that says what went wrong failed at something, though it counted no file. */
const failedAtLeast = (failed: number, errors: readonly string[]) =>
	errors.length > 0 ? Math.max(failed, 1) : failed;

export function syncEntries(runs: readonly SyncRun[]): HistoryEntry[] {
	return runs.map((run) => ({
		key: `r${run.id}`,
		scope: "sync",
		id: run.id,
		startedAt: run.startedAt,
		finishedAt: run.finishedAt,
		place: targetPlace(run),
		flow: "out",
		about: null,
		recorded: {
			counts: sumOps([
				{ op: "remove", n: run.deleted },
				{ op: "fail", n: failedAtLeast(run.failed, run.errors) },
				{ op: "skip", n: run.skipped },
			]),
			touched: run.uploaded,
		},
		errors: run.errors,
		content: { kind: "files" },
	}));
}

const ACTIVITY: Record<ActivityKind, { op: Op; flow: HistoryEntry["flow"] }> = {
	import: { op: "download", flow: "in" },
	rekordbox: { op: "upload", flow: "out" },
};

/** What an activity names: an import its albums as "Artist — Album", an export its playlists. */
function itemSubject(item: string, kind: ActivityKind): Subject {
	if (kind === "rekordbox") {
		return { kind: "item", itemKind: "playlist", name: item };
	}
	const [artist = "", ...rest] = item.split(" — ");
	return rest.length === 0
		? { kind: "album", title: item, artist: "" }
		: { kind: "album", title: rest.join(" — "), artist };
}

function aboutImport({ items: [first, ...others] }: Activity): string | null {
	if (first === undefined) {
		return null;
	}
	return others.length === 0 ? first : countOf(others.length + 1, "album");
}

/** An import folder's or the rekordbox file's runs, at `place`. */
export function activityEntries(
	runs: readonly Activity[],
	kind: ActivityKind,
	place: Place,
): HistoryEntry[] {
	const { op, flow } = ACTIVITY[kind];
	return runs.map((run) => ({
		key: `a${run.id}`,
		scope: "activity",
		id: run.id,
		startedAt: run.startedAt,
		finishedAt: run.finishedAt,
		place,
		flow,
		about: kind === "import" ? aboutImport(run) : null,
		recorded: {
			counts: sumOps([
				{ op, n: run.ok },
				{ op: "fail", n: failedAtLeast(run.failed, run.errors) },
				{ op: "skip", n: run.skipped },
			]),
			touched: 0,
		},
		errors: run.errors,
		content: {
			kind: "items",
			rows: run.items.map((item) => ({
				key: item,
				op,
				subject: itemSubject(item, kind),
				details: [],
			})),
		},
	}));
}

/** Several sources' runs in one history, newest first. */
export function mergedHistory(...lists: readonly (readonly HistoryEntry[])[]): HistoryEntry[] {
	return lists.flat().sort((a, b) => b.finishedAt - a.finishedAt);
}

/** What a sync did to a file: its op, words for one its sign does not explain, and its failing. */
const RUN_FILE: Record<RunFile["kind"], { op: Op; words: string | null; undone: string }> = {
	upload: { op: "upload", words: null, undone: "Not uploaded" },
	replace: { op: "replace", words: null, undone: "Not replaced" },
	move: { op: "move", words: null, undone: "Not moved" },
	update: { op: "download", words: null, undone: "Import failed" },
	merge: { op: "change", words: "Tags merged", undone: "Not merged" },
	delete: { op: "remove", words: null, undone: "Not removed" },
	sidecar: { op: "remove", words: "macOS ._ file", undone: "Not removed" },
	conflict: { op: "wait", words: "Left alone", undone: "Left alone" },
};

/** Where a file is, or where it went from and to; one only renamed keeps its folder in sight. */
function whereDetails(path: FolderPath, from: FolderPath | null): Detail[] {
	if (from === null) {
		return folderDetail(path);
	}
	const [was, now] = [from.slice(0, -1), path.slice(0, -1)];
	const renamed = from.at(-1) !== path.at(-1);
	const moved = was.join("/") !== now.join("/");
	return [
		...(moved
			? [{ kind: "moved", change: { type: "folder", was, now } } as const]
			: folderDetail(path)),
		...(renamed
			? ([
					{
						kind: "moved",
						change: { type: "fileName", was: from.at(-1) ?? null, now: path.at(-1) ?? null },
					},
				] as const)
			: []),
	];
}

/** One file a sync touched, as a row. */
export function runFileRow(file: RunFile): ChangeRow {
	const { op, words } = RUN_FILE[file.kind];
	const path = folderPath(file.path);
	const from = file.from === null ? null : folderPath(file.from);
	return {
		key: String(file.n),
		op: file.error === null ? op : "fail",
		subject: { kind: "file", path },
		details: [
			...whereDetails(path, from),
			...(words === null ? [] : [{ kind: "item", op: "change", words } as const]),
		],
		...(file.size === null ? {} : { size: file.size }),
	};
}

/** What a sync could not do: its files' failures, and the ones it wrote down about no file. */
export function runFailures(
	errors: readonly string[],
	files: readonly RunFile[],
): readonly Failure[] {
	const failed = files.flatMap((file): Failure[] =>
		file.error === null
			? []
			: [
					{
						path: folderPath(file.path),
						reason: file.error,
						undone: RUN_FILE[file.kind].undone,
					},
				],
	);
	const told = new Set(failed.map((failure) => failure.path.join("/")));
	return [
		...failed,
		...errors.map(readFailure).filter(({ path }) => path.length === 0 || !told.has(path.join("/"))),
	];
}

/** What a run did, as far as it is known. */
export interface RunCounts {
	counts: readonly OpCount[];
	/** Files that were sent, moved or merged, while which was which is not known. */
	touched: number;
	/** It did nothing, and that is certain. */
	idle: boolean;
}

const changes = ({ op }: OpCount) => op !== "skip";

/** Files of a run older than this are forgotten (`db::RUN_FILES_KEEP_SECONDS`). */
const FILES_KEPT_SECONDS = 90 * 24 * 60 * 60;

/**
 * What a run did: counted from its own files (`files`) once they are read, until then and where
 * they are forgotten from what was written down, which says less.
 */
export function runCounts(
	{ recorded, content, finishedAt }: HistoryEntry,
	files: readonly RunFile[] | undefined,
	now: number,
): RunCounts {
	const nothing = recorded.touched === 0 && !recorded.counts.some(changes);
	if (content.kind === "items") {
		return { ...recorded, idle: nothing };
	}
	if (files === undefined || files.length === 0) {
		// A run that only brought songs in wrote down no count of them: its files alone say so.
		const idle = files !== undefined && nothing && now - finishedAt < FILES_KEPT_SECONDS;
		return { ...recorded, idle };
	}
	const done = files.map((file) => ({ op: runFileRow(file).op, n: 1 }));
	const failedFiles = done.filter(({ op }) => op === "fail").length;
	const failed = recorded.counts.find(({ op }) => op === "fail")?.n ?? 0;
	return {
		counts: sumOps([
			...done,
			{ op: "fail", n: Math.max(0, failed - failedFiles) },
			...recorded.counts.filter(({ op }) => op === "skip"),
		]),
		touched: 0,
		idle: false,
	};
}

/** Runs next to each other that did nothing, as one, or a run on its own. */
export type RunGroup =
	| { kind: "run"; entry: HistoryEntry }
	| { kind: "idle"; entries: readonly HistoryEntry[] };

/** Gathers runs in a row that did nothing, so the ones that did something are found among them. */
export function gatherIdle(
	entries: readonly HistoryEntry[],
	isIdle: (entry: HistoryEntry) => boolean,
): RunGroup[] {
	const groups: RunGroup[] = [];
	let idle: HistoryEntry[] = [];
	const close = () => {
		const [only] = idle;
		if (only !== undefined) {
			groups.push(
				idle.length === 1 ? { kind: "run", entry: only } : { kind: "idle", entries: idle },
			);
		}
		idle = [];
	};
	for (const entry of entries) {
		if (isIdle(entry)) {
			idle.push(entry);
		} else {
			close();
			groups.push({ kind: "run", entry });
		}
	}
	close();
	return groups;
}

const BROUGHT_IN: ReadonlySet<RunFile["kind"]> = new Set(["update", "merge"]);
const SENT_OUT: ReadonlySet<RunFile["kind"]> = new Set([
	"upload",
	"replace",
	"move",
	"delete",
	"sidecar",
	"merge",
]);

/** Which way a run's songs went between this device and the place. */
export function runDirection(entry: HistoryEntry, files: readonly RunFile[]): Direction {
	const cameIn = files.some((file) => BROUGHT_IN.has(file.kind));
	const wentOut = files.some((file) => SENT_OUT.has(file.kind));
	if (cameIn) {
		return wentOut ? "both" : "in";
	}
	return entry.flow;
}
