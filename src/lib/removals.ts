import type { FileRemoval, RemovedSong, WhyRemovalWaits } from "#/lib/api.ts";
import { songs } from "#/lib/library-changes.ts";
import { TRASH } from "#/lib/platform.ts";

/**
 * Songs removed from the shared library. A song deleted in the app leaves the Remote Library and
 * every device on its own (`sync/trash.rs`); the ones here wait for someone's word
 * ({@link removalGroups}) or can be restored ({@link deletionsOf}).
 */

/** How many songs may go at once without asking (`LIMIT` in `libsync/removals.rs`). */
export const REMOVALS_WITHOUT_ASKING = 25;

/** Who took a set of songs out of the shared library, as far as one name covers them all. */
type RemovedBy =
	| { kind: "here" }
	| { kind: "device"; name: string }
	/** Several devices, or this one and others: each song says who. */
	| { kind: "several" };

type WhoRemoved = Pick<RemovedSong, "by" | "here">;

export function removedBy(removed: readonly WhoRemoved[]): RemovedBy {
	if (removed.every((song) => song.here)) {
		return { kind: "here" };
	}
	const names = new Set(removed.map((song) => song.by));
	const [name] = names;
	return names.size === 1 && name !== undefined && removed.every((song) => !song.here)
		? { kind: "device", name }
		: { kind: "several" };
}

/** The heading over songs that wait: who removed them, and how many. */
export function removalsTitle(removed: readonly WhoRemoved[]): string {
	const count = songs(removed.length);
	const by = removedBy(removed);
	switch (by.kind) {
		case "here":
			return `You removed ${count}`;
		case "device":
			return `${by.name} removed ${count}`;
		case "several":
			return `${count} removed from the shared library`;
	}
}

/** Who removed one song, for a line of its own. */
export function removalBy(removal: WhoRemoved): string {
	return removal.here ? "this device" : removal.by;
}

/** What is said above the removals that wait for one reason. */
const WHY_IT_WAITS: Record<WhyRemovalWaits, [one: string, many: string]> = {
	tooMany: [
		`It was one of more than ${REMOVALS_WITHOUT_ASKING} songs removed at once, so it waits for your OK.`,
		`More than ${REMOVALS_WITHOUT_ASKING} songs at once wait for your OK.`,
	],
	editedAfter: [
		"Someone changed it after that, so it waits for you to choose.",
		"Someone changed them after that, so they wait for you to choose.",
	],
	alreadyWaiting: [
		"That was before this device started removing songs on its own.",
		"That was before this device started removing songs on its own.",
	],
	missingOnly: [
		"Its file went missing there. Nobody is known to have deleted it.",
		"Their files went missing there. Nobody is known to have deleted them.",
	],
	noCopyKept: [
		"The Remote Library has no copy of it to keep for 30 days.",
		"The Remote Library has no copies of them to keep for 30 days.",
	],
	clockWrong: [
		"The clock of a device is wrong, so it is not clear what happened last.",
		"The clock of a device is wrong, so it is not clear what happened last.",
	],
	trashRefused: [
		`The ${TRASH} on this device did not take the file. manplay tries again later.`,
		`The ${TRASH} on this device did not take the files. manplay tries again later.`,
	],
	remoteRefused: [
		"The Remote Library did not move the file. manplay tries again later.",
		"The Remote Library did not move the files. manplay tries again later.",
	],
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
		return { why, text: WHY_IT_WAITS[why][removals.length === 1 ? 0 : 1], removals };
	}).filter((group) => group.removals.length > 0);
}

/** What only this song can say about why it waits. */
export function removalDetail(
	removal: FileRemoval,
	ago: (unixSeconds: number) => string,
): string | null {
	switch (removal.why) {
		case "editedAfter":
			return `changed by ${removal.editedBy}, ${ago(removal.editedAt)}`;
		case "trashRefused":
		case "remoteRefused":
			return removal.said;
		default:
			return null;
	}
}

const ON_THIS_DEVICE: Record<FileRemoval["onThisDevice"], string | null> = {
	file: null,
	streamed: "Streamed, no file here",
	nothing: "Not on this device",
};

/** What this device has of a removed song, when that is not its file. */
export function onThisDevice(removal: FileRemoval): string | null {
	return ON_THIS_DEVICE[removal.onThisDevice];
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

export function deletionTitle(deletion: Deletion): string {
	const [only, ...others] = deletion.songs;
	return only !== undefined && others.length === 0 ? songTitle(only) : songs(deletion.songs.length);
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

/** Said when songs cannot come back, by title. */
export function goneText(titles: readonly string[]): string {
	const what = titles.length === 1 ? "The file of" : "The files of";
	return `${what} ${titles.join(", ")} ${titles.length === 1 ? "is" : "are"} gone. The Remote Library keeps removed songs for 30 days.`;
}
