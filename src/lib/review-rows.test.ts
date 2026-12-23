import { describe, expect, it } from "vitest";
import type { Resolution, SyncAction } from "#/lib/api.ts";
import { TRASH } from "#/lib/platform.ts";
import { askedFields, leftBehindRow, reviewRow } from "#/lib/review-rows.ts";
import type { IncomingAction, ThereChoice, ThereFile } from "#/lib/sync-choices.ts";
import type { ReviewItem, SendAction } from "#/lib/sync-review-model.ts";

const action = (kind: SyncAction["kind"], extra: Partial<SyncAction> = {}): SyncAction => ({
	id: 1,
	targetId: 1,
	kind,
	rel: ["Artist", "Album", "song.flac"],
	from: null,
	size: 10,
	remoteSize: null,
	note: null,
	optional: false,
	tags: null,
	localSize: null,
	merge: null,
	trackId: null,
	duplicateOf: null,
	place: null,
	handling: null,
	...extra,
});
const send = (kind: SendAction["kind"], extra?: Partial<SyncAction>): ReviewItem => ({
	side: "send",
	action: action(kind, extra) as SendAction,
});
const bring = (kind: IncomingAction["kind"], extra?: Partial<SyncAction>): ReviewItem => ({
	side: "bring",
	action: action(kind, extra) as IncomingAction,
});
const there: ReviewItem = {
	side: "there",
	file: {
		key: "a.mp3",
		rel: ["a.mp3"],
		size: 10,
		pull: null,
		remove: null,
		note: null,
		suggested: "leave",
	} satisfies ThereFile,
};

const decide = (choice?: Resolution, set: ThereChoice = "leave") => ({
	choiceOf: () => choice,
	there: () => set,
});

const TAGS = [{ field: "genre", from: "House", to: "Deep House" }];
const GENRE = {
	kind: "value",
	field: "Genre",
	change: { type: "names", was: ["House"], now: ["Deep House"] },
};
const MERGE = [
	{ field: "genre", base: "House", mine: "Deep House", theirs: "House", side: "mine" as const },
	{ field: "year", base: "2023", mine: "2024", theirs: "2022", side: null },
];
const file = (text: string) => ({ kind: "note", field: "File", text });

describe("reviewRow", () => {
	it.each<{ name: string; item: ReviewItem; choice?: Resolution; op: string; details: unknown[] }>([
		{
			name: "a new song",
			item: send("upload"),
			op: "upload",
			details: [{ kind: "item", op: "upload", words: "New" }],
		},
		{
			name: "a newer file without readable tags",
			item: send("replace"),
			op: "replace",
			details: [file("Differs from the copy there")],
		},
		{
			name: "a replace with a reason of its own says that instead",
			item: send("replace", { note: "Likely a tag edit" }),
			op: "replace",
			details: [file("Likely a tag edit")],
		},
		{
			name: "edited tags with their old values",
			item: send("replace", { tags: TAGS }),
			op: "replace",
			details: [GENRE],
		},
		{
			name: "a move to another folder",
			item: send("move", { from: ["Unsorted", "song.flac"] }),
			op: "move",
			details: [
				{
					kind: "value",
					field: "Folder",
					change: { type: "folder", was: ["Unsorted"], now: ["Artist", "Album"] },
				},
			],
		},
		{
			name: "a rename in one folder",
			item: send("move", { from: ["Artist", "Album", "old.flac"] }),
			op: "move",
			details: [
				{
					kind: "value",
					field: "File name",
					change: { type: "fileName", was: "old.flac", now: "song.flac" },
				},
			],
		},
		{
			name: "a newer file there",
			item: bring("update"),
			op: "download",
			details: [file("Newer there"), file(`Yours goes to the ${TRASH}.`)],
		},
		{
			name: "a merge that waits shows only what is settled",
			item: bring("merge", { merge: MERGE }),
			op: "wait",
			details: [GENRE],
		},
		{
			name: "a settled merge keeps the asked field out, as its choice stays in view",
			item: bring("merge", { merge: MERGE }),
			choice: { fields: { year: "theirs" } },
			op: "change",
			details: [GENRE],
		},
		{ name: "a conflict that waits", item: bring("conflict"), op: "wait", details: [] },
		{
			name: "a conflict settled for this copy",
			item: bring("conflict"),
			choice: { fields: {}, keep: "mine" },
			op: "replace",
			details: [],
		},
		{
			name: "a conflict settled for the copy there",
			item: bring("conflict"),
			choice: { fields: {}, keep: "theirs" },
			op: "download",
			details: [],
		},
	])("$name", ({ item, choice, op, details }) => {
		const row = reviewRow(item, decide(choice));
		expect(row.op).toBe(op);
		expect(row.details).toEqual(details);
	});

	it.each<{ set: ThereChoice; op: string }>([
		{ set: "pull", op: "download" },
		{ set: "delete", op: "remove" },
		{ set: "leave", op: "skip" },
	])("a file only there set to $set", ({ set, op }) => {
		expect(reviewRow(there, decide(undefined, set)).op).toBe(op);
	});

	it("a move copies nothing, so it has no size", () => {
		expect(reviewRow(send("move"), decide()).size).toBeUndefined();
		expect(reviewRow(send("upload"), decide()).size).toBe(10);
	});
});

describe("askedFields", () => {
	it("are the ones both sides changed", () => {
		const merge = action("merge", { merge: MERGE }) as IncomingAction;
		expect(askedFields(merge).map((field) => field.field)).toEqual(["year"]);
		expect(askedFields(action("update") as IncomingAction)).toEqual([]);
	});
});

describe("leftBehindRow", () => {
	it("is named by the path the file leaves", () => {
		const move = {
			side: "send" as const,
			action: action("move", { from: ["Unsorted", "song.flac"] }) as SendAction,
		};
		expect(leftBehindRow(move)).toMatchObject({
			op: "move",
			subject: { kind: "file", path: ["Unsorted", "song.flac"] },
		});
	});
});
