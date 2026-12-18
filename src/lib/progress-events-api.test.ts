import { describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(), convertFileSrc: (p: string) => p }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn() }));

const { analysisProgressSchema, syncProgressSchema } = await import("#/lib/api.ts");

describe("analysisProgressSchema", () => {
	it.each([
		["the start", { phase: "analyzing", done: 0, total: 9, failed: 0, current: null }],
		[
			"a song just analysed",
			{ phase: "analyzing", done: 4, total: 9, failed: 1, current: "/m/a.mp3" },
		],
		["a file being saved", { phase: "saving", done: 2, total: 9, failed: 0, current: "a.mp3" }],
	])("takes %s", (_name, payload) => {
		expect(analysisProgressSchema.parse(payload)).toEqual(payload);
	});

	it.each([
		["an unknown phase", { phase: "waiting", done: 0, total: 9, failed: 0, current: null }],
		["no failed count", { phase: "analyzing", done: 0, total: 9, current: null }],
		["no current song", { phase: "analyzing", done: 0, total: 9, failed: 0 }],
		[
			"a count that is not whole",
			{ phase: "saving", done: 0.5, total: 9, failed: 0, current: null },
		],
	])("refuses %s", (_name, payload) => {
		expect(analysisProgressSchema.safeParse(payload).success).toBe(false);
	});
});

describe("syncProgressSchema", () => {
	it.each([
		[
			"a file under way",
			{ targetId: 1, done: 3, total: 12, failed: 0, current: "a/b.mp3", automatic: false },
		],
		[
			"the end of a sync of the app's own",
			{ targetId: 1, done: 12, total: 12, failed: 2, current: "", automatic: true },
		],
	])("takes %s", (_name, payload) => {
		expect(syncProgressSchema.parse(payload)).toEqual(payload);
	});

	it.each([
		["no failed count", { targetId: 1, done: 3, total: 12, current: "a.mp3", automatic: false }],
		["no destination", { done: 3, total: 12, failed: 0, current: "a.mp3", automatic: false }],
		[
			"a missing file name",
			{ targetId: 1, done: 3, total: 12, failed: 0, current: null, automatic: false },
		],
		[
			"not whether someone started it",
			{ targetId: 1, done: 3, total: 12, failed: 0, current: "a.mp3" },
		],
	])("refuses %s", (_name, payload) => {
		expect(syncProgressSchema.safeParse(payload).success).toBe(false);
	});
});
