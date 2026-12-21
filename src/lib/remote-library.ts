import type { LibrarySyncStatus } from "#/lib/api.ts";
import { describeError } from "#/lib/errors.ts";
import { timeAgo } from "#/lib/format.ts";
import type { DestinationStatus } from "#/lib/sync-status.ts";

/** How many things wait for a person, by where they are answered on the page. */
export interface Waiting {
	/** Songs whose files the last read left to the user. */
	files: number;
	/** Removed songs whose removal waits. */
	removals: number;
	/** Tags and playlists a sync was asked to delete at once. */
	heldDeletes: number;
	/** Items with the same name on two sides. */
	clashes: number;
}

/** What is known of the Remote Library this device is in. */
export interface RemoteFacts {
	/** The run that moves songs now. */
	run: { done: number; total: number } | null;
	/** The shared library's own syncing; undefined until it is read. */
	status: LibrarySyncStatus | undefined;
	/** The last read of the songs there; null for a library kept in the library folder. */
	files: DestinationStatus | null;
	waiting: Omit<Waiting, "files">;
}

/** How the Remote Library stands, as its sidebar row and the top of its page say it. */
export type RemoteState =
	| { kind: "syncing"; done: number; total: number }
	| { kind: "needsYou"; count: number }
	| { kind: "paused" }
	| { kind: "error"; message: string }
	| { kind: "reading" }
	/** Changes that sync on their own, with nothing to decide. */
	| { kind: "onTheirOwn"; files: number }
	| { kind: "inSync" };

/**
 * One state out of everything known: what moves now, then what waits for the user, as that is
 * what they can act on, then what keeps it from syncing.
 */
export function remoteState(facts: RemoteFacts): RemoteState {
	const { run, status, files } = facts;
	if (run !== null) {
		return { kind: "syncing", ...run };
	}
	const count = needsYouCount(facts);
	if (count > 0) {
		return { kind: "needsYou", count };
	}
	if (status?.auto === false) {
		return { kind: "paused" };
	}
	if (status?.last?.error) {
		return { kind: "error", message: status.last.error };
	}
	switch (files?.kind) {
		case "error":
			return { kind: "error", message: files.message };
		case "scanning":
		case "waiting":
			return { kind: "reading" };
		case "onTheirOwn":
			return { kind: "onTheirOwn", files: files.files };
		case "changes":
			return { kind: "onTheirOwn", files: files.toPull + files.toPush };
		default:
			return status === undefined ? { kind: "reading" } : { kind: "inSync" };
	}
}

/** How many things wait for a person, wherever on the page they are answered. */
export function needsYouCount({ files, waiting }: Pick<RemoteFacts, "files" | "waiting">): number {
	return (
		(files?.kind === "needsYou" ? files.files : 0) +
		waiting.removals +
		waiting.heldDeletes +
		waiting.clashes
	);
}

/** The state in a few words, for the sidebar's hint and the page's first line. */
export function remoteStateText(state: RemoteState): string {
	switch (state.kind) {
		case "syncing":
			return state.total > 0
				? `Syncing ${state.done.toLocaleString()} of ${state.total.toLocaleString()}`
				: "Syncing";
		case "needsYou":
			return `${state.count.toLocaleString()} ${state.count === 1 ? "needs" : "need"} you`;
		case "paused":
			return "Paused on this device";
		case "error":
			return "The last sync did not finish";
		case "reading":
			return "Checking for changes";
		case "onTheirOwn":
			return `${state.files.toLocaleString()} ${state.files === 1 ? "change syncs on its" : "changes sync on their"} own`;
		case "inSync":
			return "In sync";
	}
}

/** How this device's own changes stand, as the top of the phone's Sync tab says it. */
export type SendingState =
	| { kind: "syncing" }
	| { kind: "failed"; message: string }
	| { kind: "unsent"; changes: number }
	| { kind: "sent" };

export function sendingState({
	syncing,
	unsent,
	last,
}: {
	syncing: boolean;
	unsent: number;
	last: LibrarySyncStatus["last"];
}): SendingState {
	if (syncing) {
		return { kind: "syncing" };
	}
	if (last?.error) {
		return { kind: "failed", message: last.error };
	}
	if (unsent > 0) {
		return { kind: "unsent", changes: unsent };
	}
	return { kind: "sent" };
}

/** How the last sync went, in a few words. */
export function lastSyncText(last: LibrarySyncStatus["last"]): string {
	if (last === null) {
		return "Not synced yet since dubpl8 opened";
	}
	const moved = [
		last.sent > 0 ? `${last.sent.toLocaleString()} sent` : null,
		last.received > 0 ? `${last.received.toLocaleString()} received` : null,
	].filter((part) => part !== null);
	return [`${last.error === null ? "Synced" : "Tried"} ${timeAgo(last.at)}`, ...moved].join(" · ");
}

/** What keeps it from syncing in plain words; how the last sync went otherwise. */
export function remoteStateDetail(state: RemoteState, last: LibrarySyncStatus["last"]): string {
	if (state.kind === "error") {
		const { title, detail } = describeError(state.message);
		return detail === null ? title : `${title}. ${detail}`;
	}
	const lastSync = lastSyncText(last);
	return state.kind === "paused"
		? `${lastSync}. Nothing goes out or comes in until you resume or press Sync now.`
		: lastSync;
}
