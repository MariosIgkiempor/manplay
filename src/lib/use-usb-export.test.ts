import { describe, expect, it } from "vitest";
import { computedKeySchema, type ExportList, type UsbLibrary } from "./api.ts";
import { EMPTY_SELECTION } from "./export-selection.ts";
import { isPreviewOfChoice, selectionFromDrive } from "./use-usb-export.ts";

describe("isPreviewOfChoice", () => {
	const chosen = { ...EMPTY_SELECTION, playlists: [1] };
	const current = {
		chosen,
		previewed: chosen,
		isSuccess: true,
		isPlaceholderData: false,
		isFetching: false,
	};

	it("takes the answer for the choice as it is now", () => {
		expect(isPreviewOfChoice(current)).toBe(true);
	});

	it.each([
		{ why: "nothing is read yet", stale: { chosen: null, previewed: null } },
		{ why: "the choice changed since", stale: { chosen: { ...chosen, playlists: [1, 2] } } },
		{ why: "the numbers are the last choice's", stale: { isPlaceholderData: true } },
		{ why: "it is being worked out again", stale: { isFetching: true } },
		{ why: "it failed", stale: { isSuccess: false } },
	])("refuses when $why", ({ stale }) => {
		expect(isPreviewOfChoice({ ...current, ...stale })).toBe(false);
	});
});

describe("selectionFromDrive", () => {
	const listOf = (
		origin: ExportList["origin"],
		name: string,
		folders: string[] = [],
	): ExportList => ({
		origin,
		folders,
		name,
		songs: 1,
		bytes: 1,
	});
	const PEAK = computedKeySchema.parse("genres.house.peak");
	const MELLOW = computedKeySchema.parse("genres.house.mellow");
	const lists = [
		listOf({ kind: "playlist", id: 1 }, "Warm-up"),
		listOf({ kind: "playlist", id: 2 }, "Peak"),
		listOf({ kind: "smart", id: 3 }, "New"),
		listOf({ kind: "smart", id: 4 }, "Banger", ["By genre", "House"]),
		listOf({ kind: "computed", key: PEAK }, "Peak", ["By genre", "House"]),
		listOf({ kind: "computed", key: MELLOW }, "Mellow", ["By genre", "House"]),
		listOf({ kind: "tag", name: "Sets/Friday" }, "Sets › Friday"),
	];
	const onDrive = (name: string, parentId = 0, isFolder = false, id = 1) => ({
		id,
		parentId,
		name,
		isFolder,
		sortOrder: 1,
		trackIds: [],
	});

	it("ticks nothing for a drive without a library", () => {
		expect(selectionFromDrive(lists, undefined)).toEqual(EMPTY_SELECTION);
	});

	it("ticks what the drive has by name, in the same folders", () => {
		const library: UsbLibrary = {
			tracks: [],
			artwork: [],
			playlists: [
				onDrive("Warm-up"),
				onDrive("Sets › Friday"),
				onDrive("New"),
				onDrive("Peak", 7),
				onDrive("Peak", 0, true),
				onDrive("By genre", 0, true, 20),
				onDrive("House", 20, true, 21),
				onDrive("Banger", 21),
				onDrive("Peak", 21),
				onDrive("Mellow", 20),
			],
		};
		expect(selectionFromDrive(lists, library)).toEqual({
			...EMPTY_SELECTION,
			playlists: [1],
			smart: [3, 4],
			computed: [PEAK],
			tags: ["Sets/Friday"],
		});
	});
});
