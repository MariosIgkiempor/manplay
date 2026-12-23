import { useSyncExternalStore } from "react";
import type { Device } from "#/lib/api.ts";
import { TRASH } from "#/lib/platform.ts";
import { REMOVALS_WITHOUT_ASKING } from "#/lib/removals.ts";
import type { TourTarget } from "#/lib/tutorial-script.ts";

/**
 * A yes/no question asked from anywhere (a menu, a keyboard shortcut): {@link askConfirm} shows
 * the app's own dialog and resolves to the answer. The dialog is `ConfirmHost`, mounted once in
 * the shell. An action that starts from a button uses `ConfirmButton` instead and needs no dialog.
 */
export interface ConfirmQuestion {
	title: string;
	/** What happens on yes, a line each. */
	lines?: readonly string[];
	confirmLabel: string;
	destructive?: boolean;
	/** The name the tutorial lights the yes button by. */
	confirmTour?: TourTarget;
}

interface Pending {
	question: ConfirmQuestion;
	resolve: (confirmed: boolean) => void;
}

let pending: Pending | null = null;
const listeners = new Set<() => void>();

function setPending(next: Pending | null) {
	pending = next;
	for (const listener of listeners) {
		listener();
	}
}

/** Asks the question. Resolves to true only when the user confirms. */
export function askConfirm(question: ConfirmQuestion): Promise<boolean> {
	return new Promise((resolve) => {
		// One question shows at a time; a second one takes the first one's place, unanswered.
		pending?.resolve(false);
		setPending({ question, resolve });
	});
}

/** Closes the open question with the user's answer. */
export function answerConfirm(confirmed: boolean): void {
	const answered = pending;
	setPending(null);
	answered?.resolve(confirmed);
}

function subscribe(listener: () => void): () => void {
	listeners.add(listener);
	return () => listeners.delete(listener);
}

/** The question being asked, or null while there is none. */
export function usePendingConfirm(): ConfirmQuestion | null {
	return useSyncExternalStore(
		subscribe,
		() => pending?.question ?? null,
		() => null,
	);
}

const named = (names: readonly string[]) =>
	names.length === 1 ? `“${names[0]}”` : `${names.length} items`;

/**
 * The question before songs of a library with a Remote Library are deleted: they leave every
 * device. `songs` is how many songs there are in what `names` names.
 */
export function removeForEveryoneQuestion(
	names: readonly string[],
	songs: number,
	library: string,
): ConfirmQuestion {
	const one = songs === 1;
	return {
		title: `Remove ${named(names)} for everyone in ${library}?`,
		lines: [
			`${one ? "It goes" : `${songs.toLocaleString()} songs go`} to the ${TRASH} on every device.`,
			"Kept for 30 days in Recently deleted.",
			...(songs > REMOVALS_WITHOUT_ASKING
				? [`More than ${REMOVALS_WITHOUT_ASKING} at once need one more OK.`]
				: []),
		],
		confirmLabel: "Remove for everyone",
		confirmTour: "remove-confirm",
		destructive: true,
	};
}

/** Asks before files or folders go to the Trash (the Recycle Bin on Windows). */
export function confirmTrash(names: readonly string[]): Promise<boolean> {
	const what = named(names);
	return askConfirm({
		title: `Move ${what} to the ${TRASH}?`,
		confirmLabel: `Move to ${TRASH}`,
		destructive: true,
	});
}

/**
 * The question before kept songs stream only. From a library folder their files go to the Trash; a
 * device that streams everything has no Trash, and lets go of its copies when it needs the room.
 */
export function streamOnlyQuestion(count: number, device: Device["songs"]): ConfirmQuestion {
	const one = count === 1;
	const what = one ? "this song" : `${count.toLocaleString()} songs`;
	return {
		title: `Stream ${what} only?`,
		lines:
			device === "streamed"
				? [
						`${one ? "Its file" : "Their files"} may be cleared from this phone.`,
						`${one ? "It still plays" : "They still play"} from the Remote Library.`,
						"Songs in a kept playlist stay kept.",
					]
				: [
						`${one ? "Its file goes" : "Their files go"} to the ${TRASH}.`,
						"They still play from the Remote Library.",
						"Songs not there yet stay kept.",
					],
		confirmLabel: "Stream only",
		destructive: device === "folder",
	};
}

export function confirmStreamOnly(count: number, device: Device["songs"]): Promise<boolean> {
	return askConfirm(streamOnlyQuestion(count, device));
}

/** The question before the BPM, key and grid set by hand on songs are worked out afresh. */
export function discardEditsQuestion(count: number): ConfirmQuestion {
	const what = count === 1 ? "this song" : `${count.toLocaleString()} songs`;
	return {
		title: `Discard your BPM, key and grid edits to ${what}?`,
		lines: ["This cannot be undone."],
		confirmLabel: "Discard edits",
		destructive: true,
	};
}

export function confirmDiscardEdits(count: number): Promise<boolean> {
	return askConfirm(discardEditsQuestion(count));
}

/** Asks before library issues are fixed; `lines` say what will change. */
export function confirmFix(lines: readonly string[]): Promise<boolean> {
	return askConfirm({ title: "Fix library issues?", lines, confirmLabel: "Fix" });
}
