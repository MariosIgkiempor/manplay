import { describe, expect, it } from "vitest";
import type { Handling, PlanId, SyncAction, TargetScan } from "#/lib/api.ts";
import { restText, splitRead, uploadsOf } from "#/lib/needs-you.ts";

const AUTOMATIC: Handling = { how: "automatic" };
const LEFT_ALONE: Handling = { how: "leftAlone" };
const CONFLICT: Handling = { how: "needsYou", why: "changedOnBoth" };
const BRING_IN: Handling = { how: "needsYou", why: "bringIn" };

const action = (id: number, over: Partial<SyncAction>): SyncAction => ({
	id,
	targetId: 1,
	kind: "upload",
	rel: ["a", `${id}.mp3`],
	from: null,
	size: 10,
	remoteSize: null,
	note: null,
	optional: false,
	tags: null,
	localSize: null,
	merge: null,
	trackId: id,
	duplicateOf: null,
	place: null,
	handling: AUTOMATIC,
	...over,
});

const read = (actions: SyncAction[], missing: TargetScan["pull"]["missing"] = []): TargetScan => ({
	targetId: 1,
	planId: "1-1" as PlanId,
	scannedAt: 0,
	plan: {
		targetId: 1,
		name: "nas",
		error: null,
		actions,
		held: [],
		inSync: 4,
		remoteTotal: 4,
		unchecked: 0,
		folders: [],
	},
	pull: { total: 4, missing, error: null },
	ignored: [],
});

const onlyThere = (id: number, handling: Handling | null) => ({
	rel: ["a", `${id}.mp3`],
	size: 10,
	otherFormat: null,
	handling,
});

describe("splitRead", () => {
	it("keeps what waits for someone, counts the reasons once a file and the rest apart", () => {
		const split = splitRead(
			read(
				[
					action(1, {}),
					action(2, { kind: "move" }),
					action(3, { kind: "delete", handling: BRING_IN }),
					action(4, { kind: "delete", handling: BRING_IN }),
					action(5, { kind: "delete", handling: LEFT_ALONE }),
					action(6, { kind: "conflict", handling: CONFLICT }),
				],
				[onlyThere(3, BRING_IN), onlyThere(4, BRING_IN), onlyThere(5, LEFT_ALONE)],
			),
		);
		expect(split?.needsYou.plan.actions.map((a) => a.id)).toEqual([3, 4, 6]);
		expect(split?.needsYou.pull.missing.map((f) => f.rel[1])).toEqual(["3.mp3", "4.mp3"]);
		expect(split?.reasons).toEqual([
			{ reason: "changedOnBoth", files: 1 },
			{ reason: "bringIn", files: 2 },
		]);
		expect(split?.onTheirOwn).toBe(2);
	});

	it.each([
		{ name: "another destination", scan: read([action(1, { handling: null })]) },
		{ name: "nothing to sync", scan: read([]) },
	])("has nothing to split: $name", ({ scan }) => {
		expect(splitRead(scan)).toBeNull();
	});
});

describe("restText", () => {
	it.each([
		[0, false, null],
		[1, false, "1 change syncs automatically."],
		[1200, false, "1,200 changes sync automatically."],
		[1, true, "1 change waits while syncing is paused on this device."],
		[2, true, "2 changes wait while syncing is paused on this device."],
	])("%i changes, paused %s: %s", (onTheirOwn, paused, expected) => {
		expect(restText(onTheirOwn, paused)).toBe(expected);
	});
});

describe("uploadsOf", () => {
	it("adds up the songs the destination lacks and nothing else", () => {
		const plan = read([
			action(1, { size: 100 }),
			action(2, { size: 20 }),
			action(3, { kind: "replace", size: 7 }),
			action(4, { kind: "delete", size: 7 }),
		]).plan;
		expect(uploadsOf(plan)).toEqual({ songs: 2, bytes: 120 });
	});
});
