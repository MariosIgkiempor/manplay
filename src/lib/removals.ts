import type { DeletedItem, FileRemoval, RemovedSong, WhyRemovalWaits } from "#/lib/api.ts";
import { folderDetail, folderPath } from "#/lib/failures.ts";
import { devicesPlace } from "#/lib/library-changes.ts";
import type { ChangeRow, Detail, Place } from "#/lib/moments.ts";
import { TRASH } from "#/lib/platform.ts";

/**
 * Songs removed from the Remote Library. A song deleted in the app leaves the Remote Library and
 * every device on its own (`sync/trash.rs`); the ones here wait for someone's word
 * ({@link removalGroups}) or can be restored ({@link deletionsOf}).
 */

/** How many songs may go at once without asking (`LIMIT` in `libsync/removals.rs`). */
export const REMOVALS_WITHOUT_ASKING = 25;

type WhoRemoved = Pick<RemovedSong, "by" | "here">;

/** Whose removals these are: this device, or the others by name. */
export function removersPlace(removed: readonly WhoRemoved[]): Place {
	return removed.every((song) => song.here)
		? { kind: "here" }
		: devicesPlace([...new Set(removed.map((song) => (song.here ? "this device" : song.by)))]);
}

/** Who deleted a shared item: the backend says "This device" for this one (`recent::THIS_DEVICE`). */
export const deletedItemPlace = ({ by }: Pick<DeletedItem, "by">): Place =>
	by === "This device" ? { kind: "here" } : devicesPlace([by]);

/** What is said above the removals that wait for one reason. */
const WHY_IT_WAITS: Record<WhyRemovalWaits, string> = {
	tooMany: `More than ${REMOVALS_WITHOUT_ASKING} at once need your OK.`,
	editedAfter: "Changed since.",
	alreadyWaiting: "From before removals were automatic.",
	missingOnly: "Missing there, not deleted in the app.",
	noCopyKept: "The Remote Library has no copy to keep.",
	clockWrong: "A device's clock is wrong, so the order is unclear.",
	trashRefused: `The ${TRASH} here refused it. Tries again later.`,
	remoteRefused: "The Remote Library refused it. Tries again later.",
};

/** In the order they are listed: what someone decided first, what went wrong last. */
const REASONS = Object.keys(WHY_IT_WAITS) as WhyRemovalWaits[];

/** Removals that wait for the same reason: one question. */
export interface RemovalGroup {
	why: WhyRemovalWaits;
	text: string;
	removals: FileRemoval[];
}

export function removalGroups(waiting: readonly FileRemoval[]): RemovalGroup[] {
	return REASONS.map((why) => {
		const removals = waiting.filter((removal) => removal.why === why);
		return { why, text: WHY_IT_WAITS[why], removals };
	}).filter((group) => group.removals.length > 0);
}

const ON_THIS_DEVICE: Record<FileRemoval["onThisDevice"], string | null> = {
	file: null,
	streamed: "Streamed, no file here",
	nothing: "Not on this device",
};

const note = (field: string, text: string): Detail => ({ kind: "note", field, text });

/** What only this song can say about why it waits. */
function whyThisSong(removal: FileRemoval, ago: (unixSeconds: number) => string): Detail[] {
	switch (removal.why) {
		case "editedAfter":
			return [note("Changed", `by ${removal.editedBy}, ${ago(removal.editedAt)}`)];
		case "trashRefused":
		case "remoteRefused":
			return [note("Reason", removal.said)];
		default:
			return [];
	}
}

/**
 * A removed song that waits, as a row: where its file is, what this device has of it, why it waits
 * and, where the ones listed with it were removed by several devices, who removed this one.
 */
export function removalRow(
	removal: FileRemoval,
	{ several, ago }: { several: boolean; ago: (unixSeconds: number) => string },
): ChangeRow {
	const here = ON_THIS_DEVICE[removal.onThisDevice];
	const by = removal.here ? "this device" : removal.by;
	return {
		key: removal.audioFp,
		op: "remove",
		subject: { kind: "song", song: removal },
		details: [
			...folderDetail(folderPath(removal.path)),
			...(several ? [note("Removed", `by ${by}, ${ago(removal.at)}`)] : []),
			...(here === null ? [] : [note("File", here)]),
			...whyThisSong(removal, ago),
		],
	};
}

/** What letting these removals through does. */
export function removeConsequence(removals: readonly FileRemoval[]): string {
	const one = removals.length === 1;
	const here = removals.some((removal) => removal.onThisDevice === "file");
	const toTrash = `${one ? "Its file goes" : "Their files go"} to the ${TRASH} on this device`;
	if (removals.some((removal) => removal.why === "noCopyKept")) {
		return `${toTrash}.`;
	}
	const there = "the Remote Library keeps a copy for 30 days";
	return here
		? `${toTrash}, and ${there}.`
		: `${one ? "It leaves" : "They leave"} every device. The Remote Library keeps a copy for 30 days.`;
}

/** What keeping these songs does. */
export function keepConsequence(removals: readonly FileRemoval[]): string {
	const one = removals.length === 1;
	const again = `Every device has ${one ? "this song" : "these songs"} again`;
	return removals.every((removal) => removal.onThisDevice === "file")
		? `${again}.`
		: `${again}, if the Remote Library still has the file.`;
}

/** Songs that were deleted together, as Recently deleted lists them. */
export interface Deletion {
	/** The same for songs deleted together. */
	id: string;
	songs: RemovedSong[];
}

/** Removed songs by the deletion they went in, newest first as they come. */
export function deletionsOf(removed: readonly RemovedSong[]): Deletion[] {
	const byDeletion = new Map<string, RemovedSong[]>();
	for (const song of removed) {
		byDeletion.set(song.deletion, [...(byDeletion.get(song.deletion) ?? []), song]);
	}
	return [...byDeletion].map(([id, together]) => ({ id, songs: together }));
}

/** The song's title, or the name of its file. */
export function songTitle(song: Pick<RemovedSong, "title" | "path">): string {
	return song.title || (song.path.split("/").pop() ?? song.path);
}

/** Something deleted, by when: songs that went together, or a tag or playlist. */
export type Deleted =
	| { kind: "songs"; key: string; at: number; deletion: Deletion }
	| { kind: "item"; key: string; at: number; item: DeletedItem };

/** Songs and items in one list, the newest deletion first. */
export function deletedNewestFirst(
	removed: readonly RemovedSong[],
	items: readonly DeletedItem[],
): Deleted[] {
	const deleted: Deleted[] = [
		...deletionsOf(removed).map(
			(deletion) =>
				({
					kind: "songs",
					key: `songs/${deletion.id}`,
					at: deletion.songs[0]?.at ?? 0,
					deletion,
				}) as const,
		),
		...items.map(
			(item) => ({ kind: "item", key: `${item.kind}/${item.uid}`, at: item.at, item }) as const,
		),
	];
	return deleted.sort((a, b) => b.at - a.at);
}

/** The songs of a deletion that can still come back. */
export function restorable(deletion: Deletion): RemovedSong[] {
	return deletion.songs.filter((song) => song.keptUntil !== null);
}

const DAY_SECONDS = 24 * 60 * 60;

/** How long a removed song can still be restored: "30 days left". */
export function timeLeft(keptUntil: number, nowMs: number = Date.now()): string {
	const days = Math.floor((keptUntil - nowMs / 1000) / DAY_SECONDS);
	return days < 1 ? "less than a day left" : days === 1 ? "1 day left" : `${days} days left`;
}

export function deletedSongRow(song: RemovedSong, nowMs?: number): ChangeRow {
	return {
		key: song.audioFp,
		op: "remove",
		subject: { kind: "song", song },
		details: [
			note("Kept", song.keptUntil === null ? "The file is gone" : timeLeft(song.keptUntil, nowMs)),
		],
	};
}

export function deletedItemRow({ kind, uid, name, songs }: DeletedItem): ChangeRow {
	return {
		key: uid,
		op: "remove",
		subject: { kind: "item", itemKind: kind, name },
		// Its rules choose a smart playlist's songs, so none were in it to count.
		details:
			kind === "smart_playlist" || songs === 0 ? [] : [note("Songs", songs.toLocaleString())],
	};
}

/** Said when songs cannot come back, by title. */
export function goneText(titles: readonly string[]): string {
	const what = titles.length === 1 ? "The file of" : "The files of";
	return `${what} ${titles.join(", ")} ${titles.length === 1 ? "is" : "are"} gone. Removed songs are kept for 30 days.`;
}
