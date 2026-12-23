import type { Resolution, SyncAction } from "#/lib/api.ts";
import {
	type IncomingAction,
	isSettled,
	type SidecarAction,
	type ThereChoice,
	type ThereFile,
} from "#/lib/sync-choices.ts";
import type { ReviewItem, SendAction } from "#/lib/sync-review-model.ts";

/**
 * The sync review told as its result: what each place holds once the sync has run. Every change
 * is filed under the place it changes (this computer's library or the destination), not under
 * the way it travels, so reading one place's list says everything that happens to it.
 */

/** A place a sync changes: the library on this computer, or the destination. */
export type Place = "here" | "there";

/**
 * Each place's own colour, so the two sides read apart at a glance: green for this computer's
 * library, the primary colour for the destination. A place is not an op: what happens inside it
 * keeps its op's colour from `OPS` (a removal is red in both). `text` for its name, `soft` for its
 * counts, `band` behind its heading.
 */
export const PLACE_LOOK: Record<Place, { text: string; soft: string; band: string }> = {
	here: {
		text: "text-success",
		soft: "bg-success/15 text-success",
		band: "bg-[color-mix(in_oklab,var(--success)_12%,var(--well))]",
	},
	there: {
		text: "text-primary",
		soft: "bg-primary/15 text-primary-ink",
		band: "bg-[color-mix(in_oklab,var(--primary)_12%,var(--well))]",
	},
};

/** Where a change lands. A merge writes the merged file to both places. */
export type Landing = Place | "both";

/** What a change does to the place it lands in. */
export type OutcomeKind =
	| "added"
	| "replaced"
	| "retagged"
	| "moved"
	| "deleted"
	| "merged"
	| "tidied";

/** The parts of a place's list, in the order they are shown. */
export type OutcomeSection = "songs" | "tags" | "tidy";

export const SECTIONS: readonly OutcomeSection[] = ["songs", "tags", "tidy"];

export const SECTION_OF: Record<OutcomeKind, OutcomeSection> = {
	added: "songs",
	replaced: "songs",
	moved: "songs",
	deleted: "songs",
	retagged: "tags",
	merged: "tags",
	tidied: "tidy",
};

/** What a line stands for: one file of the review, or every macOS `._` file of one place. */
export type OutcomeSource =
	| { type: "item"; item: ReviewItem }
	| { type: "sidecars"; actions: readonly SidecarAction[] };

/** Unique within one review. */
export type OutcomeKey = string & { readonly __brand: "OutcomeKey" };

/** One change, filed under where it lands. */
export interface OutcomeLine {
	key: OutcomeKey;
	targetId: number;
	lands: Landing;
	kind: OutcomeKind;
	source: OutcomeSource;
}

/** A file edited on both sides: nothing happens to it until the user settles it. */
export interface Question {
	key: OutcomeKey;
	targetId: number;
	action: IncomingAction;
}

/** A file only on the destination that is set to stay there, still open to a choice. */
export interface LeftAlone {
	key: OutcomeKey;
	targetId: number;
	file: ThereFile;
}

/** One destination's part of the review. */
export interface DestinationFiles {
	targetId: number;
	send: readonly SendAction[];
	incoming: readonly IncomingAction[];
	there: readonly ThereFile[];
	sidecars: readonly SidecarAction[];
}

/** What the user has settled so far. */
export interface Decisions {
	picked: (a: SyncAction) => boolean;
	choiceOf: (a: IncomingAction) => Resolution | undefined;
	there: (targetId: number, f: ThereFile) => ThereChoice;
}

export interface Outcome {
	/** Every change that runs or could, in an order that ticking does not change. */
	planned: OutcomeLine[];
	/** Changes that run. */
	lines: OutcomeLine[];
	/** Changes the user unticked, with where they would have landed. */
	skipped: OutcomeLine[];
	questions: Question[];
	leftAlone: LeftAlone[];
}

const actionKey = (a: SyncAction) => `action:${a.id}` as OutcomeKey;

/** Where a sent file lands and what it does there: always the destination. */
function sendKind(a: SendAction): OutcomeKind {
	if (a.kind === "move") {
		return "moved";
	}
	if (a.kind === "replace") {
		return (a.tags?.length ?? 0) > 0 ? "retagged" : "replaced";
	}
	return "added";
}

/** Where a settled edit from the destination lands, and what it does there. */
function incomingLanding(
	a: IncomingAction,
	choice: Resolution | undefined,
): { lands: Landing; kind: OutcomeKind } {
	if (a.kind === "merge") {
		return { lands: "both", kind: "merged" };
	}
	if (a.kind === "conflict") {
		return { lands: choice?.keep === "mine" ? "there" : "here", kind: "replaced" };
	}
	return { lands: "here", kind: (a.tags?.length ?? 0) > 0 ? "retagged" : "replaced" };
}

/** Each place's macOS `._` files as one line: they are ticked and unticked together. */
function sidecarLines(d: DestinationFiles): OutcomeLine[] {
	const places: { lands: Place; place: SidecarAction["place"] }[] = [
		{ lands: "here", place: "library" },
		{ lands: "there", place: "destination" },
	];
	return places.flatMap(({ lands, place }) => {
		const actions = d.sidecars.filter((a) => a.place === place);
		if (actions.length === 0) {
			return [];
		}
		return [
			{
				key: `sidecars:${d.targetId}:${lands}` as OutcomeKey,
				targetId: d.targetId,
				lands,
				kind: "tidied",
				source: { type: "sidecars", actions },
			},
		];
	});
}

/** Files a line or set aside: what runs, what is skipped, what needs the user. */
const emptyOutcome = (): Outcome => ({
	planned: [],
	lines: [],
	skipped: [],
	questions: [],
	leftAlone: [],
});

/**
 * Whether a line runs: its change is ticked (every one of its `._` files), or it is a file only
 * there, which runs by its choice.
 */
export function lineRuns(line: OutcomeLine, picked: (a: SyncAction) => boolean): boolean {
	if (line.source.type === "sidecars") {
		return line.source.actions.every(picked);
	}
	const { item } = line.source;
	return item.side === "there" || picked(item.action);
}

function file(out: Outcome, line: OutcomeLine, picked: (a: SyncAction) => boolean) {
	out.planned.push(line);
	(lineRuns(line, picked) ? out.lines : out.skipped).push(line);
}

function sortSends(out: Outcome, d: DestinationFiles, decide: Decisions) {
	for (const a of d.send) {
		const line: OutcomeLine = {
			key: actionKey(a),
			targetId: d.targetId,
			lands: "there",
			kind: sendKind(a),
			source: { type: "item", item: { side: "send", action: a } },
		};
		file(out, line, decide.picked);
	}
}

function sortIncoming(out: Outcome, d: DestinationFiles, decide: Decisions) {
	for (const a of d.incoming) {
		const choice = decide.choiceOf(a);
		if (!isSettled(a, choice)) {
			out.questions.push({ key: actionKey(a), targetId: d.targetId, action: a });
			continue;
		}
		const line: OutcomeLine = {
			key: actionKey(a),
			targetId: d.targetId,
			...incomingLanding(a, choice),
			source: { type: "item", item: { side: "bring", action: a } },
		};
		file(out, line, decide.picked);
	}
}

function sortThere(out: Outcome, d: DestinationFiles, decide: Decisions) {
	for (const f of d.there) {
		const key = `there:${d.targetId}:${f.key}` as OutcomeKey;
		const choice = decide.there(d.targetId, f);
		if (choice === "leave") {
			out.leftAlone.push({ key, targetId: d.targetId, file: f });
			continue;
		}
		const line: OutcomeLine = {
			key,
			targetId: d.targetId,
			lands: choice === "pull" ? "here" : "there",
			kind: choice === "pull" ? "added" : "deleted",
			source: { type: "item", item: { side: "there", file: f } },
		};
		file(out, line, decide.picked);
	}
}

/** Sorts one destination's files into what runs, what is skipped, what needs the user. */
function destinationOutcome(d: DestinationFiles, decide: Decisions): Outcome {
	const out = emptyOutcome();
	sortSends(out, d, decide);
	sortIncoming(out, d, decide);
	sortThere(out, d, decide);
	for (const line of sidecarLines(d)) {
		file(out, line, decide.picked);
	}
	return out;
}

/** The whole review as its result, destination by destination, in one list each. */
export function outcomeOf(destinations: readonly DestinationFiles[], decide: Decisions): Outcome {
	const all = destinations.map((d) => destinationOutcome(d, decide));
	return {
		planned: all.flatMap((o) => o.planned),
		lines: all.flatMap((o) => o.lines),
		skipped: all.flatMap((o) => o.skipped),
		questions: all.flatMap((o) => o.questions),
		leftAlone: all.flatMap((o) => o.leftAlone),
	};
}

/** Whether a change lands in `place`. */
export const landsIn = (line: OutcomeLine, place: Place): boolean =>
	line.lands === place || line.lands === "both";

/** The changes landing in one place, optionally of one destination and one section. */
export function linesFor(
	lines: readonly OutcomeLine[],
	place: Place,
	filter: { targetId?: number; section?: OutcomeSection } = {},
): OutcomeLine[] {
	return lines.filter(
		(l) =>
			landsIn(l, place) &&
			(filter.targetId === undefined || l.targetId === filter.targetId) &&
			(filter.section === undefined || SECTION_OF[l.kind] === filter.section),
	);
}

/** How many files a line stands for: one, or every `._` file it removes. */
export const filesIn = (line: OutcomeLine): number =>
	line.source.type === "sidecars" ? line.source.actions.length : 1;

const plural = (n: number, one: string, many = `${one}s`) =>
	`${n.toLocaleString()} ${n === 1 ? one : many}`;

/** One kind of change landing in a place, said in a few words: "3 new songs". */
export interface Phrase {
	section: OutcomeSection;
	text: string;
	/** What it says is a removal. */
	removes: boolean;
}

const SONG_WORDS: { kind: OutcomeKind; one: string }[] = [
	{ kind: "added", one: "new song" },
	{ kind: "replaced", one: "replaced file" },
	{ kind: "moved", one: "moved song" },
	{ kind: "deleted", one: "deleted song" },
];

/** What one section brings to a place, a phrase per kind of change; empty when nothing lands. */
function phrasesOf(lines: readonly OutcomeLine[], section: OutcomeSection): Phrase[] {
	const mine = lines.filter((l) => SECTION_OF[l.kind] === section);
	if (mine.length === 0) {
		return [];
	}
	if (section === "songs") {
		return SONG_WORDS.flatMap(({ kind, one }) => {
			const n = mine.filter((l) => l.kind === kind).length;
			return n > 0 ? [{ section, text: plural(n, one), removes: kind === "deleted" }] : [];
		});
	}
	if (section === "tags") {
		return [{ section, text: `tag edits on ${plural(mine.length, "song")}`, removes: false }];
	}
	const files = mine.reduce((n, l) => n + filesIn(l), 0);
	return [{ section, text: `${plural(files, "macOS ._ file")} removed`, removes: true }];
}

/** Every section that brings something to `place`, in order. */
export function phrasesFor(lines: readonly OutcomeLine[], place: Place): Phrase[] {
	const landing = lines.filter((l) => landsIn(l, place));
	return SECTIONS.flatMap((s) => phrasesOf(landing, s));
}
