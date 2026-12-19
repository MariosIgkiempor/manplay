import { describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(), convertFileSrc: (p: string) => p }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn() }));

const { editHistoryEntrySchema, historyDeviceEditsSchema, runFileSchema } = await import(
	"#/lib/api.ts"
);

const ENTRY = {
	n: 3,
	at: 1_700_000_000,
	device: { id: "dev", name: "Laptop", here: false },
	kind: "track_tag",
	item: "uid/fp1",
	itemName: "Deep",
	song: { audioFp: "fp1", trackId: 4, title: "Song", artist: "Artist" },
	field: "present",
	value: true,
	previous: null,
	batch: 1_700_000_000_123,
	setting: null,
};

const KEY_NOTATION = {
	...ENTRY,
	kind: "library_setting",
	item: "key_format",
	itemName: null,
	song: null,
	field: "value",
	value: "camelot",
	previous: "musical",
	setting: { label: "Key notation", from: "Musical", to: "Camelot", tone: "change" },
};

describe("editHistoryEntrySchema", () => {
	it.each([
		["a song's edit from another device", ENTRY],
		["an edit made here, to no song", { ...ENTRY, song: null, itemName: null, batch: null }],
		[
			"a song no longer in the library",
			{ ...ENTRY, song: { audioFp: "f", trackId: null, title: null, artist: null } },
		],
		["a value of any shape", { ...ENTRY, value: { rules: [] }, previous: [1, 2] }],
		["a library setting in words", KEY_NOTATION],
	])("takes %s", (_name, payload) => {
		expect(editHistoryEntrySchema.parse(payload)).toEqual(payload);
	});

	it.each([
		["no device", { ...ENTRY, device: undefined }],
		["a time that is not whole", { ...ENTRY, at: 1.5 }],
		["a device without its name", { ...ENTRY, device: { id: "d", here: true } }],
		["no field", { ...ENTRY, field: undefined }],
		["a song without its audio", { ...ENTRY, song: { trackId: 1, title: null, artist: null } }],
		["no setting at all", { ...ENTRY, setting: undefined }],
		[
			"a setting in an unknown tone",
			{ ...KEY_NOTATION, setting: { ...KEY_NOTATION.setting, tone: "loud" } },
		],
	])("refuses %s", (_name, payload) => {
		expect(editHistoryEntrySchema.safeParse(payload).success).toBe(false);
	});
});

describe("historyDeviceEditsSchema", () => {
	it.each([
		["a device", { device: ENTRY.device, edits: 4, lastAt: 1 }, true],
		["a negative count", { device: ENTRY.device, edits: -1, lastAt: 1 }, false],
	])("checks %s", (_name, payload, ok) => {
		expect(historyDeviceEditsSchema.safeParse(payload).success).toBe(ok);
	});
});

describe("runFileSchema", () => {
	it.each([
		["an upload", { n: 0, kind: "upload", path: "a/b.mp3", from: null, size: 10, error: null }],
		["a move", { n: 1, kind: "move", path: "b.mp3", from: "a.mp3", size: 10, error: null }],
		["a failure", { n: 2, kind: "delete", path: "a.mp3", from: null, size: null, error: "gone" }],
	])("takes %s", (_name, payload) => {
		expect(runFileSchema.parse(payload)).toEqual(payload);
	});

	it.each([
		["an unknown kind", { n: 0, kind: "copy", path: "a", from: null, size: 1, error: null }],
		["a negative size", { n: 0, kind: "upload", path: "a", from: null, size: -1, error: null }],
		["no place in the order", { kind: "upload", path: "a", from: null, size: 1, error: null }],
		["no path", { n: 0, kind: "upload", from: null, size: 1, error: null }],
	])("refuses %s", (_name, payload) => {
		expect(runFileSchema.safeParse(payload).success).toBe(false);
	});
});
