import { describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(), convertFileSrc: (p: string) => p }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn() }));

const { songFetchProgressSchema } = await import("#/lib/api.ts");

describe("songFetchProgressSchema", () => {
	it.each([
		["a download under way", { done: 3, total: 40, failed: 1, current: "Artist/Album/01.flac" }],
		["no download running", { done: 0, total: 0, failed: 0, current: null }],
	])("takes %s", (_name, payload) => {
		expect(songFetchProgressSchema.parse(payload)).toEqual(payload);
	});

	it.each([
		["a count that is not whole", { done: 1.5, total: 40, failed: 0, current: null }],
		["a count as text", { done: "3", total: 40, failed: 0, current: null }],
		["no total", { done: 3, failed: 0, current: null }],
		["no failed count", { done: 3, total: 40, current: null }],
		["a song that is not text", { done: 3, total: 40, failed: 0, current: 7 }],
		["nothing", null],
	])("refuses %s", (_name, payload) => {
		expect(songFetchProgressSchema.safeParse(payload).success).toBe(false);
	});
});
