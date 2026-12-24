import { describe, expect, it } from "vitest";
import type { Device, LibraryHome } from "#/lib/api.ts";
import { historyOfOldRemoteTab, historyViews, shownHistoryView } from "#/lib/history-views.ts";
import { type HistoryView, oldRemoteHistorySchema } from "#/lib/place-routes.ts";

const OUTSIDE: LibraryHome = { kind: "none" };
const ON_TARGET: LibraryHome = { kind: "target", targetId: 1, name: "Booth Library" };
const IN_FOLDER: LibraryHome = { kind: "folder", root: "/Music", name: null };

describe("historyViews", () => {
	it.each<[string, LibraryHome, Device["songs"], HistoryView[]]>([
		["outside a library", OUTSIDE, "folder", ["edits"]],
		["outside a library, streaming", OUTSIDE, "streamed", ["edits"]],
		["in a library kept elsewhere", ON_TARGET, "folder", ["edits", "changes", "files"]],
		["in a library kept elsewhere, streaming", ON_TARGET, "streamed", ["edits", "changes"]],
		["in a library in the library folder", IN_FOLDER, "folder", ["edits", "changes"]],
	])("offers what there is %s", (_, home, songs, views) => {
		expect(historyViews(home, songs)).toEqual(views);
	});
});

describe("shownHistoryView", () => {
	it.each<[HistoryView | undefined, HistoryView[], HistoryView]>([
		[undefined, ["edits", "changes", "files"], "edits"],
		["changes", ["edits", "changes"], "changes"],
		["files", ["edits", "changes", "files"], "files"],
		["files", ["edits", "changes"], "edits"],
		["changes", ["edits"], "edits"],
	])("asked for %s among %j, shows %s", (asked, offered, shown) => {
		expect(shownHistoryView(asked, offered)).toBe(shown);
	});
});

describe("historyOfOldRemoteTab", () => {
	it.each([
		{ raw: { tab: "history" }, search: { view: "changes" } },
		{ raw: { tab: "history", view: "files" }, search: { view: "files" } },
		{ raw: { tab: "history", view: "songs" }, search: { view: "changes" } },
		{ raw: { tab: "history", kind: "cues" }, search: { view: "edits", kind: "cues" } },
		{ raw: { tab: "history", device: "dev-1" }, search: { view: "edits", device: "dev-1" } },
		{
			raw: { tab: "history", view: "changes", device: "dev-1", kind: "cues" },
			search: { view: "changes", device: "dev-1", kind: "cues" },
		},
		{ raw: { tab: "history", kind: "nothing", device: "" }, search: { view: "changes" } },
	])("leads $raw to $search", ({ raw, search }) => {
		expect(historyOfOldRemoteTab(oldRemoteHistorySchema.parse(raw))).toEqual(search);
	});
});
