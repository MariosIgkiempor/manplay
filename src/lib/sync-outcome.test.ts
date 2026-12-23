import { describe, expect, it } from "vitest";
import type { Resolution, SyncAction } from "#/lib/api.ts";
import type { IncomingAction, SidecarAction, ThereChoice, ThereFile } from "#/lib/sync-choices.ts";
import {
	type Decisions,
	type DestinationFiles,
	type Landing,
	lineRuns,
	linesFor,
	type OutcomeKind,
	outcomeOf,
	PLACE_LOOK,
	phrasesFor,
} from "#/lib/sync-outcome.ts";
import type { SendAction } from "#/lib/sync-review-model.ts";

let nextId = 1;
const action = (kind: SyncAction["kind"], extra: Partial<SyncAction> = {}): SyncAction => ({
	id: nextId++,
	targetId: 1,
	kind,
	rel: ["Artist", "Album", `song-${nextId}.flac`],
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

const thereFile = (key: string, extra: Partial<ThereFile> = {}): ThereFile => ({
	key,
	rel: key.split("/"),
	size: 10,
	pull: null,
	remove: null,
	note: null,
	suggested: "leave",
	...extra,
});

const destination = (files: Partial<DestinationFiles>): DestinationFiles => ({
	targetId: 1,
	send: [],
	incoming: [],
	there: [],
	sidecars: [],
	...files,
});

const decisions = (over: Partial<Decisions> = {}): Decisions => ({
	picked: () => true,
	choiceOf: () => undefined,
	there: (_id, f) => f.suggested,
	...over,
});

const TAGS = [{ field: "genre", from: "House", to: "Deep House" }];

describe("outcomeOf", () => {
	it.each<{ name: string; files: Partial<DestinationFiles>; lands: Landing; kind: OutcomeKind }>([
		{
			name: "a new song goes there",
			files: { send: [action("upload") as SendAction] },
			lands: "there",
			kind: "added",
		},
		{
			name: "a changed file replaces theirs",
			files: { send: [action("replace") as SendAction] },
			lands: "there",
			kind: "replaced",
		},
		{
			name: "changed tags edit theirs",
			files: { send: [action("replace", { tags: TAGS }) as SendAction] },
			lands: "there",
			kind: "retagged",
		},
		{
			name: "a move moves theirs",
			files: { send: [action("move") as SendAction] },
			lands: "there",
			kind: "moved",
		},
		{
			name: "their tag edit comes here",
			files: { incoming: [action("update", { tags: TAGS }) as IncomingAction] },
			lands: "here",
			kind: "retagged",
		},
		{
			name: "their changed file replaces yours",
			files: { incoming: [action("update") as IncomingAction] },
			lands: "here",
			kind: "replaced",
		},
		{
			name: "a settled merge goes to both",
			files: { incoming: [action("merge", { merge: [] }) as IncomingAction] },
			lands: "both",
			kind: "merged",
		},
	])("$name", ({ files, lands, kind }) => {
		const { lines } = outcomeOf([destination(files)], decisions());
		expect(lines.map((l) => [l.lands, l.kind])).toEqual([[lands, kind]]);
	});

	it.each<{ keep: NonNullable<Resolution["keep"]>; lands: Landing }>([
		{ keep: "mine", lands: "there" },
		{ keep: "theirs", lands: "here" },
	])("a conflict kept as $keep lands $lands", ({ keep, lands }) => {
		const conflict = action("conflict") as IncomingAction;
		const { lines, questions } = outcomeOf(
			[destination({ incoming: [conflict] })],
			decisions({ choiceOf: () => ({ keep, fields: {} }) }),
		);
		expect(questions).toEqual([]);
		expect(lines.map((l) => l.lands)).toEqual([lands]);
	});

	it.each<{ name: string; a: IncomingAction }>([
		{ name: "a conflict with no copy chosen", a: action("conflict") as IncomingAction },
		{
			name: "a merge with a field both sides edited",
			a: action("merge", {
				merge: [{ field: "title", base: "a", mine: "b", theirs: "c", side: null }],
			}) as IncomingAction,
		},
	])("$name is a question, not a change", ({ a }) => {
		const out = outcomeOf([destination({ incoming: [a] })], decisions());
		expect(out.questions.map((q) => q.action.id)).toEqual([a.id]);
		expect(out.lines).toEqual([]);
		expect(out.skipped).toEqual([]);
	});

	it.each<{ choice: ThereChoice; lands: Landing | null; kind: OutcomeKind | null }>([
		{ choice: "pull", lands: "here", kind: "added" },
		{ choice: "delete", lands: "there", kind: "deleted" },
		{ choice: "leave", lands: null, kind: null },
	])("a file only there set to $choice", ({ choice, lands, kind }) => {
		const f = thereFile("A/B/x.mp3", {
			pull: { rel: ["A", "B", "x.mp3"], size: 10 },
			remove: action("delete") as never,
		});
		const out = outcomeOf([destination({ there: [f] })], decisions({ there: () => choice }));
		expect(out.lines.map((l) => [l.lands, l.kind])).toEqual(lands ? [[lands, kind]] : []);
		expect(out.leftAlone.length).toBe(lands ? 0 : 1);
	});

	it("an unticked change is skipped with where it would land", () => {
		const a = action("upload") as SendAction;
		const out = outcomeOf([destination({ send: [a] })], decisions({ picked: () => false }));
		expect(out.lines).toEqual([]);
		expect(out.skipped.map((l) => l.lands)).toEqual(["there"]);
	});

	it("keeps every change in its place when it is unticked", () => {
		const sends = [action("upload"), action("upload"), action("move")] as SendAction[];
		const [, second] = sends;
		const all = outcomeOf([destination({ send: sends })], decisions());
		const without = outcomeOf(
			[destination({ send: sends })],
			decisions({ picked: (a) => a.id !== second?.id }),
		);
		expect(without.planned.map((l) => l.key)).toEqual(all.planned.map((l) => l.key));
		expect(without.lines).toHaveLength(2);
	});

	it("macOS ._ files run only when every one of them is ticked", () => {
		const sidecars = [
			action("sidecar", { place: "library" }),
			action("sidecar", { place: "library" }),
		] as SidecarAction[];
		const [first] = sidecars;
		const { lines } = outcomeOf([destination({ sidecars })], decisions());
		const [line] = lines;
		expect(line && lineRuns(line, (a) => a.id === first?.id)).toBe(false);
		expect(line && lineRuns(line, () => true)).toBe(true);
	});

	it("macOS ._ files are one line per place", () => {
		const sidecars = [
			action("sidecar", { place: "destination" }),
			action("sidecar", { place: "destination" }),
			action("sidecar", { place: "library" }),
		] as SidecarAction[];
		const { lines } = outcomeOf([destination({ sidecars })], decisions());
		expect(lines.map((l) => [l.lands, l.kind])).toEqual([
			["here", "tidied"],
			["there", "tidied"],
		]);
	});
});

describe("phrasesFor", () => {
	const files = destination({
		send: [
			action("upload") as SendAction,
			action("upload") as SendAction,
			action("move") as SendAction,
			action("replace", { tags: TAGS }) as SendAction,
		],
		incoming: [action("merge", { merge: [] }) as IncomingAction],
		sidecars: [action("sidecar", { place: "destination" })] as SidecarAction[],
	});
	const { lines } = outcomeOf([files], decisions());

	it.each<{ place: "here" | "there"; texts: string[] }>([
		{
			place: "there",
			texts: ["2 new songs", "1 moved song", "tag edits on 2 songs", "1 macOS ._ file removed"],
		},
		{ place: "here", texts: ["tag edits on 1 song"] },
	])("says what $place gets", ({ place, texts }) => {
		expect(phrasesFor(lines, place).map((p) => p.text)).toEqual(texts);
	});

	it("marks a section that only removes", () => {
		const f = thereFile("x.mp3", { remove: action("delete") as never });
		const out = outcomeOf([destination({ there: [f] })], decisions({ there: () => "delete" }));
		expect(phrasesFor(out.lines, "there")).toEqual([
			{ section: "songs", text: "1 deleted song", removes: true },
		]);
	});

	it("lists a place's lines by section", () => {
		expect(linesFor(lines, "there", { section: "tags" }).map((l) => l.kind)).toEqual([
			"retagged",
			"merged",
		]);
	});
});

describe("PLACE_LOOK", () => {
	it("draws the library and the destination in colours of their own", () => {
		for (const part of ["text", "soft", "band"] as const) {
			expect(PLACE_LOOK.here[part]).not.toBe(PLACE_LOOK.there[part]);
		}
		expect(PLACE_LOOK.here.text).toBe("text-success");
		expect(PLACE_LOOK.there.text).toBe("text-primary");
	});
});
