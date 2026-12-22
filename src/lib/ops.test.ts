import { describe, expect, it } from "vitest";
import type { Tone } from "#/components/diff-view.tsx";
import type { RunFile } from "#/lib/api.ts";
import type { RowEffect, SongGroupKind } from "#/lib/export-rows.ts";
import type { EditTone } from "#/lib/library-history.ts";
import { countOps, OP_ORDER, OPS, type Op } from "#/lib/ops.ts";
import type { ThereChoice } from "#/lib/sync-choices.ts";
import type { Place } from "#/lib/sync-outcome.ts";

/**
 * The op each kind of the old tables is. Typed by their kinds, so a kind added to one of them
 * does not compile here until it is given an op.
 */
const OLD_TABLES = {
	diffTone: { add: "add", change: "change", move: "move", remove: "remove" } satisfies Record<
		Tone,
		Op
	>,
	editTone: { add: "add", change: "change", remove: "remove" } satisfies Record<EditTone, Op>,
	runFile: {
		upload: "upload",
		replace: "replace",
		move: "move",
		update: "download",
		merge: "change",
		delete: "remove",
		sidecar: "remove",
		conflict: "wait",
	} satisfies Record<RunFile["kind"], Op>,
	place: { here: "download", there: "upload" } satisfies Record<Place, Op>,
	thereChoice: { pull: "download", delete: "remove", leave: "skip" } satisfies Record<
		ThereChoice,
		Op
	>,
	effect: {
		new: "add",
		changed: "change",
		moved: "move",
		upToDate: "skip",
		notWritten: "wait",
		stays: "skip",
		removed: "remove",
		deleted: "remove",
	} satisfies Record<RowEffect["kind"], Op>,
	songGroup: {
		copy: "upload",
		add: "add",
		takeOut: "remove",
		delete: "remove",
		there: "skip",
	} satisfies Record<Exclude<SongGroupKind, "all">, Op>,
};

describe("OPS", () => {
	it("orders every op once", () => {
		expect(new Set(OP_ORDER)).toEqual(new Set(Object.keys(OPS)));
		expect(OP_ORDER).toHaveLength(Object.keys(OPS).length);
	});

	it("gives each op its own sign and word", () => {
		const looks = Object.values(OPS);
		expect(new Set(looks.map((l) => l.sign)).size).toBe(looks.length);
		expect(new Set(looks.map((l) => l.word)).size).toBe(looks.length);
	});

	it("has an op for every kind the old tables drew", () => {
		const used = Object.values(OLD_TABLES).flatMap((table) => Object.values(table));
		for (const op of used) {
			expect(OPS[op].text).toMatch(/^text-/);
		}
	});

	it("colours an op the way the History page does", () => {
		expect(OPS.add.text).toBe("text-success");
		expect(OPS.remove.text).toBe("text-destructive");
		expect(OPS.change.text).toBe("text-warning");
		expect(OPS.move.text).toBe("text-move");
		expect(OPS.upload.text).toBe("text-success");
		expect(OPS.skip.text).toBe("text-muted-foreground");
		expect(OPS.fail.text).toBe("text-destructive");
	});
});

describe("countOps", () => {
	it("counts each op once, in the order counts are read", () => {
		const ops: Op[] = ["remove", "upload", "remove", "change"];
		expect(countOps(ops.map((op) => ({ op })))).toEqual([
			{ op: "upload", n: 1 },
			{ op: "change", n: 1 },
			{ op: "remove", n: 2 },
		]);
	});
});
