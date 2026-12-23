import { describe, expect, it } from "vitest";
import type { LibraryChange } from "#/lib/api.ts";
import { batchMoment } from "#/lib/library-changes.ts";
import type { ChangeRow, Detail } from "#/lib/moments.ts";
import type { OpCount } from "#/lib/ops.ts";

const PLAIN: LibraryChange = {
	kind: "playlist",
	name: "Warmup",
	standing: "existing",
	renamedFrom: null,
	mergedInto: null,
	rulesChanged: false,
	iconChanged: false,
	oneOfChanged: false,
	exportNameChanged: false,
	namingChanged: false,
	moved: false,
	groupByChanged: false,
	songsAdded: 0,
	songsRemoved: 0,
	songsMoved: 0,
	count: 0,
};

const batchOf = (...changes: Partial<LibraryChange>[]) =>
	batchMoment({
		id: 1,
		at: 5,
		by: ["studio-mac"],
		undone: false,
		changes: changes.map((change) => ({ ...PLAIN, ...change })),
	});

/** A detail as a line of text, to read a row at a glance. */
function line(detail: Detail): string {
	switch (detail.kind) {
		case "item":
			return [detail.words, detail.into].filter(Boolean).join(" into ");
		case "note":
			return `${detail.field}: ${detail.text}`;
		case "held":
			return `${detail.of}: ${detail.counts.map(({ op, n }) => `${op} ${n}`).join(", ")}`;
		case "value":
			return `${detail.field}: ${"was" in detail.change ? `${String(detail.change.was)} → ${String(detail.change.now)}` : ""}`;
		case "folder":
		case "moved":
			return detail.kind;
	}
}

const named = ({ subject }: ChangeRow) => (subject.kind === "item" ? subject.name : undefined);

describe("batchMoment", () => {
	it.each<[string, Partial<LibraryChange>, op: string, lines: string[]]>([
		[
			"a new list with songs",
			{ standing: "created", songsAdded: 3 },
			"add",
			["New playlist", "Songs: add 3"],
		],
		["one song each way", { songsAdded: 1, songsRemoved: 1 }, "change", ["Songs: add 1, remove 1"]],
		["a reorder", { songsMoved: 2 }, "change", ["Songs: move 2"]],
		["a rename", { renamedFrom: "Opening" }, "change", ["Name: Opening → Warmup"]],
		["a merge", { kind: "tag", mergedInto: "House" }, "change", ["Merged into House"]],
		["a delete", { standing: "deleted" }, "remove", ["Deleted"]],
		["a restore", { standing: "restored", songsAdded: 4 }, "add", ["Restored", "Songs: add 4"]],
		["new rules", { kind: "smart_playlist", rulesChanged: true }, "change", ["Rules: Changed"]],
		[
			"a list put in a folder",
			{ kind: "smart_playlist", moved: true },
			"change",
			["Folder: Changed"],
		],
		[
			"a folder grouped by other tags",
			{ kind: "smart_folder", groupByChanged: true },
			"change",
			["Group by: Changed"],
		],
	])("%s", (_name, change, op, lines) => {
		const [row] = batchOf(change).rows;
		expect(row && [row.op, named(row), row.details.map(line)]).toEqual([op, "Warmup", lines]);
	});

	it.each<[Partial<LibraryChange>, name: string, op: string, line: string]>([
		[{ kind: "analysis", count: 1200 }, "BPM, key and grids", "change", "Songs: change 1200"],
		[{ kind: "cues", count: 2 }, "Cues", "change", "Songs: change 2"],
		[{ kind: "tag_custom", count: 1 }, "Metadata", "change", "Values: change 1"],
		[{ kind: "song_tags", count: 2 }, "Song tags", "change", "Songs: change 2"],
		[{ kind: "covers", count: 1 }, "Covers", "change", "Songs: change 1"],
		[{ kind: "songs_moved", count: 4 }, "Files", "move", "Songs: move 4"],
		[{ kind: "songs_added", count: 1 }, "New songs", "add", "Songs: add 1"],
		[{ kind: "ignored_paths", count: 2 }, "Ignored files", "change", "Paths: change 2"],
	])("names what the songs' own data is: %o", (change, name, op, text) => {
		const [row] = batchOf({ name: "", ...change }).rows;
		expect(row && [row.op, named(row), row.details.map(line)]).toEqual([op, name, [text]]);
	});

	it("puts every library setting in one row, last", () => {
		const { rows } = batchOf(
			{ kind: "library_setting", name: "Key notation" },
			{ songsAdded: 1 },
			{ kind: "library_setting", name: "Re-analysis" },
		);
		expect(rows.map((row) => [named(row), row.details.map(line)])).toEqual([
			["Warmup", ["Songs: add 1"]],
			["Library settings", ["Key notation: Changed", "Re-analysis: Changed"]],
		]);
	});

	it("says an item that lost its name is a deleted one", () => {
		expect(batchOf({ name: "", standing: "deleted" }).rows.map(named)).toEqual([null]);
	});

	it("counts every value and song", () => {
		expect(
			batchOf({ standing: "created", songsAdded: 3 }, { kind: "tag", renamedFrom: "a" }).counts,
		).toEqual([
			{ op: "add", n: 4 },
			{ op: "change", n: 1 },
		] satisfies OpCount[]);
	});

	it.each<[string[], string[]]>([
		[[], ["Another device"]],
		[["studio-mac"], ["studio-mac"]],
		[
			["booth", "studio-mac"],
			["booth", "studio-mac"],
		],
	])("comes from %j", (by, names) => {
		const { route } = batchMoment({ id: 1, at: 5, by, undone: false, changes: [] });
		const from =
			route.kind === "between" && route.from.kind === "devices" ? route.from.devices : [];
		expect(from.map((device) => device.name)).toEqual(names);
	});
});
