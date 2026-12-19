import type { BackupRun, BackupStatus, SyncRun } from "#/lib/api.ts";
import type { RecordTone } from "#/lib/vinyl.ts";

/** What a Backup's state asks of the user. */
export type BackupNeed =
	/** Nothing. */
	| "none"
	/** To let through what it holds: removals, files to replace, or both. */
	| "letThrough"
	/** To point it at another folder: this one is not this device's to write to. */
	| "anotherFolder"
	/** To enter the destination's key, which is not on this computer. */
	| "credentials";

/** A Backup's state in words. */
export interface BackupStanding {
	tone: "busy" | "ok" | "waiting" | "warning";
	/** A few words, for a row. */
	title: string;
	/** What it means, or what went wrong. */
	detail: string;
	need: BackupNeed;
}

const count = (n: number, one: string, many: string) =>
	`${n.toLocaleString()} ${n === 1 ? one : many}`;

export function backupStanding(status: BackupStatus): BackupStanding {
	switch (status.kind) {
		case "notYet":
			return {
				tone: "waiting",
				title: "Not backed up yet",
				detail: "The first copy starts on its own.",
				need: "none",
			};
		case "running":
			return {
				tone: "busy",
				title: "Backing up…",
				detail: "Comparing the folder with your library and copying what changed.",
				need: "none",
			};
		case "upToDate":
			return {
				tone: "ok",
				title: "Up to date",
				detail: "Runs on its own after each change, and every 10 minutes.",
				need: "none",
			};
		case "incomplete":
			return {
				tone: "warning",
				title: `${count(status.failed, "file", "files")} not copied`,
				detail: "The next run tries again.",
				need: "none",
			};
		case "unreachable":
			return {
				tone: "warning",
				title: "Can't be reached",
				detail: `${status.error}. Tried again every 10 minutes.`,
				need: "none",
			};
		case "needsCredentials":
			return {
				tone: "warning",
				title: "Needs its access key",
				detail: "The key is not on this computer. A Backup never holds keys.",
				need: "credentials",
			};
		case "failed":
			return { tone: "warning", title: "Could not run", detail: status.error, need: "none" };
		case "held":
			return { tone: "warning", ...heldStanding(status), need: "letThrough" };
		case "claimedByAnotherDevice":
			return {
				tone: "warning",
				title: `${status.deviceName} backs up here`,
				detail: "A folder is the Backup of one device. Nothing is written here.",
				need: "anotherFolder",
			};
		case "holdsSharedLibrary":
			return {
				tone: "warning",
				title: "Holds a shared library",
				detail: "A Backup needs a folder of its own. Nothing is written here.",
				need: "anotherFolder",
			};
	}
}

/** What a Backup holds back for the user, in words. */
function heldStanding({
	removals,
	differing,
}: Extract<BackupStatus, { kind: "held" }>): Pick<BackupStanding, "title" | "detail"> {
	if (differing === 0) {
		return {
			title: `${count(removals, "removal waits", "removals wait")} for you`,
			detail: "Many songs left your library at once. Their files stay here until you say so.",
		};
	}
	if (removals === 0) {
		return {
			title: `${count(differing, "file differs", "files differ")} from your songs`,
			detail:
				"This Backup did not put them here, so they stay as they are until you say so. Those songs are not backed up meanwhile.",
		};
	}
	return {
		title: `${count(removals, "removal", "removals")} and ${count(differing, "file", "files")} wait for you`,
		detail:
			"Many songs left your library at once, and some files here differ from your songs. All of them stay as they are until you say so.",
	};
}

/** What a run did, one phrase each; empty when there was nothing to do. */
export function runParts(
	run: Pick<BackupRun, "uploaded" | "moved" | "replaced" | "removed">,
): string[] {
	const parts: [number, string][] = [
		[run.uploaded, "copied"],
		[run.moved, "moved"],
		[run.replaced, "replaced"],
		[run.removed, "removed"],
	];
	return parts.filter(([n]) => n > 0).map(([n, what]) => `${n.toLocaleString()} ${what}`);
}

const TONE_RECORD: Record<BackupStanding["tone"], RecordTone> = {
	ok: "ok",
	warning: "warn",
	busy: "cut",
	waiting: "cut",
};

/**
 * The record on the header of a Backup, or of every Backup: green while each one is safe, amber
 * while one waits for the person or cannot run.
 */
export function backupRecord(statuses: readonly BackupStatus[]): RecordTone {
	const tones = statuses.map((status) => TONE_RECORD[backupStanding(status).tone]);
	if (tones.includes("warn")) {
		return "warn";
	}
	return tones.length > 0 && tones.every((tone) => tone === "ok") ? "ok" : "cut";
}

/** One day of a Backup's recent past, as its runs left it in the history. */
export interface BackupDay {
	/** Unix seconds at the start of the local day. */
	start: number;
	/** Files its runs copied, moved, replaced or removed. */
	files: number;
	/** A run that day left files out. */
	failed: boolean;
	/** False for a day older than every run the history still lists, when it was cut short. */
	known: boolean;
}

/**
 * The last `days` days of one Backup, the oldest first, from the history of every place's runs.
 * `complete` is false when the history read stopped at its limit: days before the oldest run it
 * holds may have had runs it no longer lists.
 */
export function backupDays(
	runs: readonly SyncRun[],
	targetId: number,
	{ complete, nowMs = Date.now(), days = 30 }: { complete: boolean; nowMs?: number; days?: number },
): BackupDay[] {
	const since =
		complete || runs.length === 0 ? -Infinity : Math.min(...runs.map((r) => r.finishedAt));
	const today = new Date(nowMs);
	return Array.from({ length: days }, (_, i) => {
		const back = days - 1 - i;
		const start =
			new Date(today.getFullYear(), today.getMonth(), today.getDate() - back).getTime() / 1000;
		const end =
			new Date(today.getFullYear(), today.getMonth(), today.getDate() - back + 1).getTime() / 1000;
		const that = runs.filter(
			(r) => r.targetId === targetId && r.finishedAt >= start && r.finishedAt < end,
		);
		return {
			start,
			files: that.reduce((n, r) => n + r.uploaded + r.deleted, 0),
			failed: that.some((r) => r.failed > 0),
			known: end > since,
		};
	});
}
