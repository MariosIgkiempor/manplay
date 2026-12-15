import { describe, expect, it } from "vitest";
import type { Grid } from "#/lib/beat-grid.ts";
import { type Cue, cueEdits, setHot } from "#/lib/cues.ts";
import { type Deck, type Draft, markSaved, openDeck, sameDraft, takeIn } from "#/lib/deck-draft.ts";
import { record, undo } from "#/lib/edit-history.ts";

const GRID: Grid = { bpm: 120, firstBeat: 0.1, barOffset: 0 };

/** Pads by slot and time, e.g. `{ 0: 1 }` for pad A at 1 s. */
const pads = (at: Readonly<Record<number, number>>): Cue[] =>
	Object.entries(at).map(([slot, start]) => ({
		slot: Number(slot),
		start,
		name: "",
		color: "#28e214",
		main: false,
	}));

const draft = (at: Readonly<Record<number, number>>, grid = GRID): Draft => ({
	grid,
	cues: pads(at),
});

const edit = (deck: Deck, next: Draft): Deck => ({
	...deck,
	history: record(deck.history, next, sameDraft),
});

const back = (deck: Deck): Deck => ({ ...deck, history: undo(deck.history) });

const times = (d: Draft) =>
	Object.fromEntries(d.cues.map((c) => [c.slot ?? "memory", c.start] as const));

describe("takeIn", () => {
	it("shows another device's pad and leaves the one edited here", () => {
		const deck = takeIn(edit(openDeck(draft({ 0: 1 })), draft({ 0: 5 })), draft({ 0: 1, 1: 9 }));
		expect(times(deck.history.present)).toEqual({ 0: 5, 1: 9 });
		expect(cueEdits(deck.saved.cues, deck.history.present.cues)).toEqual([
			{ kind: "pad", pad: 0, cue: { start: 5, name: "", color: "#28e214" } },
		]);
	});

	it("keeps another device's pad when the edit here is undone", () => {
		const deck = takeIn(edit(openDeck(draft({ 0: 1 })), draft({ 0: 5 })), draft({ 0: 1, 1: 9 }));
		expect(times(back(deck).history.present)).toEqual({ 0: 1, 1: 9 });
	});

	it("keeps an unsaved edit to the very pad another device changed", () => {
		const deck = takeIn(edit(openDeck(draft({ 0: 1 })), draft({ 0: 5 })), draft({ 0: 7 }));
		expect(times(deck.history.present)).toEqual({ 0: 5 });
		expect(cueEdits(deck.saved.cues, deck.history.present.cues)).toHaveLength(1);
	});

	it("takes a pad another device cleared out of every step, leaving none that does nothing", () => {
		let deck = openDeck(draft({ 0: 1 }));
		deck = markSaved(edit(deck, draft({ 0: 5 })), draft({ 0: 5 }), null);
		deck = takeIn(deck, draft({}));
		expect(times(deck.history.present)).toEqual({});
		expect(deck.history.past).toEqual([]);
	});

	it("takes in a grid changed elsewhere, unless it has an unsaved edit here", () => {
		const theirs = { ...GRID, firstBeat: 0.3 };
		const mine = { ...GRID, bpm: 121 };
		const untouched = takeIn(openDeck(draft({})), draft({}, theirs));
		expect(untouched.history.present.grid).toEqual(theirs);
		const edited = takeIn(edit(openDeck(draft({})), draft({}, mine)), draft({}, theirs));
		expect(edited.history.present.grid).toEqual(mine);
	});

	it("reverts to what the song has elsewhere, not to what it had before that", () => {
		const deck = takeIn(openDeck(draft({ 0: 1 })), draft({ 0: 2 }));
		expect(sameDraft(deck.opened, deck.history.present)).toBe(true);
	});

	it("changes nothing when nothing changed", () => {
		const deck = openDeck(draft({ 0: 1 }));
		expect(takeIn(deck, draft({ 0: 1 }))).toBe(deck);
	});
});

describe("markSaved", () => {
	it("does not take an edit undone during the save for another device's", () => {
		const sent = draft({ 0: 5 });
		let deck = back(edit(openDeck(draft({ 0: 1 })), sent));
		deck = takeIn(markSaved(deck, sent, null), sent);
		expect(times(deck.history.present)).toEqual({ 0: 1 });
	});

	it("takes on the grid as the app keeps it, unless it was edited since", () => {
		const sent = draft({}, { ...GRID, firstBeat: 0.6 });
		const deck = edit(openDeck(draft({})), sent);
		expect(markSaved(deck, sent, GRID).history.present.grid).toBe(GRID);
		const later = edit(deck, draft({}, { ...GRID, bpm: 90 }));
		expect(markSaved(later, sent, GRID).history.present.grid.bpm).toBe(90);
	});
});

describe("cueEdits", () => {
	it("names only what changed: a set pad, a cleared one, the memory cues", () => {
		const from = pads({ 0: 1, 1: 2, 2: 3 });
		const start: Cue = { slot: null, start: 0.3, name: "", color: "", main: true };
		const to = [...setHot(from, 0, 4).filter((c) => c.slot !== 1), start];
		expect(cueEdits(from, to)).toEqual([
			{ kind: "pad", pad: 0, cue: { start: 4, name: "", color: "#28e214" } },
			{ kind: "pad", pad: 1, cue: null },
			{ kind: "memory", cues: [{ start: 0.3, name: "", color: "", main: true }] },
		]);
		expect(cueEdits(from, from)).toEqual([]);
	});
});
