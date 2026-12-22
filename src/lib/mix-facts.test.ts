import { describe, expect, it } from "vitest";
import { createFakeBackend } from "#/harness/fake-backend.ts";
import { type PerformState, performStateSchema, toControlPosition } from "#/lib/api.ts";
import { mixFacts, NO_MIX, sameMix } from "#/lib/mix-facts.ts";

const EMPTY: PerformState = performStateSchema.parse(
	createFakeBackend("full").run("perform_start", { output: { kind: "automatic" } }).result,
);

const withDeckTwo = (deck: Partial<PerformState["decks"][1]>): PerformState => ({
	...EMPTY,
	decks: [EMPTY.decks[0], { ...EMPTY.decks[1], ...deck }],
});

describe("mixFacts", () => {
	it("starts with nothing loaded and the crossfader in the middle", () => {
		expect(mixFacts(EMPTY)).toEqual(NO_MIX);
	});

	it.each<[string, Partial<PerformState["decks"][1]>, Partial<typeof NO_MIX.two>]>([
		["loaded", { loaded: true }, { loaded: true }],
		["playing", { loaded: true, playing: true }, { loaded: true, playing: true }],
		["synced", { loaded: true, sync: true }, { loaded: true, synced: true }],
	])("says deck two is %s, and nothing of deck one", (_, deck, two) => {
		expect(mixFacts(withDeckTwo(deck))).toEqual({
			...NO_MIX,
			two: { ...NO_MIX.two, ...two },
		});
	});

	it.each([
		[0, false],
		[0.5, false],
		[0.94, false],
		[0.95, true],
		[1, true],
	])("the crossfader at %d is across: %s", (crossfader, across) => {
		expect(mixFacts({ ...EMPTY, crossfader: toControlPosition(crossfader) }).acrossToTwo).toBe(
			across,
		);
	});
});

describe("sameMix", () => {
	it.each<[string, Partial<PerformState["decks"][1]>, boolean]>([
		["the song moving on", { position: 12 }, true],
		["a song loaded", { loaded: true }, false],
		["Play", { playing: true }, false],
		["Sync", { sync: true }, false],
	])("%s leaves the facts the same: %s", (_, deck, same) => {
		expect(sameMix(NO_MIX, mixFacts(withDeckTwo(deck)))).toBe(same);
	});
});
