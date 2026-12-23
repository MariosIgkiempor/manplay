import type { FieldMerge, Resolution, SyncAction } from "#/lib/api.ts";
import type { ChangeRow, Detail, Subject } from "#/lib/moments.ts";
import type { Op } from "#/lib/ops.ts";
import { TRASH } from "#/lib/platform.ts";
import type { IncomingAction } from "#/lib/sync-choices.ts";
import {
	itemKey,
	opOf,
	type ReviewDecisions,
	type ReviewItem,
	relOf,
	type SendAction,
} from "#/lib/sync-review-model.ts";
import { mergeDetails, tagDetails } from "#/lib/tag-change.ts";

/**
 * The sync review's files as the rows every page draws: what the sync will do to each, in the
 * words its history will use. What the user still chooses is drawn beside them, not here.
 */

const noteDetail = (text: string): Detail => ({ kind: "note", field: "File", text });
const noteDetails = (note: string | null): Detail[] => (note === null ? [] : [noteDetail(note)]);
const isNew = (op: Op): Detail => ({ kind: "item", op, words: "New" });

/** Where a move takes a file: another folder, another name, or both. */
function moveDetails(from: readonly string[], to: readonly string[]): Detail[] {
	const [was, now] = [from.slice(0, -1), to.slice(0, -1)];
	const details: Detail[] = [];
	if (was.join("/") !== now.join("/")) {
		details.push({ kind: "value", field: "Folder", change: { type: "folder", was, now } });
	}
	if (from.at(-1) !== to.at(-1)) {
		const change = { type: "fileName", was: from.at(-1) ?? null, now: to.at(-1) ?? null } as const;
		details.push({ kind: "value", field: "File name", change });
	}
	return details;
}

/** A file that takes another's place: its tags where they are known, else why it does. */
function replacedDetails(a: SyncAction, why: string): Detail[] {
	const tags = tagDetails(a.tags ?? []);
	return tags.length > 0 ? [...tags, ...noteDetails(a.note)] : [noteDetail(a.note ?? why)];
}

function sendDetails(a: SendAction): Detail[] {
	switch (a.kind) {
		case "upload":
			return [isNew("upload"), ...noteDetails(a.note)];
		case "replace":
			return replacedDetails(a, "Differs from the copy there");
		case "move":
			return [...(a.from === null ? [] : moveDetails(a.from, a.rel)), ...noteDetails(a.note)];
	}
}

/** The fields a merge asks about: both sides changed them. */
export const askedFields = (a: IncomingAction): readonly FieldMerge[] =>
	a.kind === "merge" ? (a.merge ?? []).filter((field) => field.side === null) : [];

function incomingDetails(a: IncomingAction, choice: Resolution | undefined): Detail[] {
	switch (a.kind) {
		case "update":
			return [
				...replacedDetails(a, "Newer there"),
				// Said beside the tags too: this is the user's own file.
				noteDetail(`Yours goes to the ${TRASH}.`),
			];
		case "merge":
			return mergeDetails(
				(a.merge ?? []).filter((field) => field.side !== null),
				choice,
			);
		case "conflict":
			return [];
	}
}

function reviewDetails(item: ReviewItem, decide: ReviewDecisions): Detail[] {
	switch (item.side) {
		case "send":
			return sendDetails(item.action);
		case "bring":
			return incomingDetails(item.action, decide.choiceOf(item.action));
		case "there":
			return [];
	}
}

/** How much a change copies; nothing for a move or a delete, which copy nothing. */
function sizeOf(item: ReviewItem): number | null {
	if (item.side === "there") {
		return item.file.size;
	}
	return item.action.kind === "move" ? null : item.action.size;
}

/** One file of the review; as its song, or by its name in a list under its folder. */
export function reviewRow(
	item: ReviewItem,
	decide: ReviewDecisions,
	subject: Subject = { kind: "file", path: relOf(item) },
): ChangeRow {
	const size = sizeOf(item);
	return {
		key: itemKey(item),
		op: opOf(item, decide),
		subject,
		details: reviewDetails(item, decide),
		...(size === null ? {} : { size }),
	};
}

/** A moved file in the folder it leaves. */
export function leftBehindRow({ action }: ReviewItem & { side: "send" }): ChangeRow {
	const from = action.from ?? action.rel;
	return {
		key: `left/${action.id}`,
		op: "move",
		subject: { kind: "file", path: from },
		details: moveDetails(from, action.rel),
	};
}
