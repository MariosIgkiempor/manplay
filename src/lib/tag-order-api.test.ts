import { beforeEach, describe, expect, it, vi } from "vitest";

const invoke = vi.fn();
vi.mock("@tauri-apps/api/core", () => ({ invoke, convertFileSrc: (p: string) => p }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn() }));

const api = await import("#/lib/api.ts");
const { EMPTY_SELECTION } = await import("#/lib/export-selection.ts");

const ORDER = api.tagOrderSchema.parse(["genre", "genre/techno", "genre/house"]);

beforeEach(() => invoke.mockReset());

describe("the sidebar's tag order goes with what is listed in it", () => {
	it.each<[command: string, call: () => Promise<unknown>]>([
		["smart_tree", () => api.smartTree(ORDER)],
		["export_lists", () => api.exportLists([], ORDER)],
		["export_word_tags", () => api.exportWordTags(EMPTY_SELECTION, ORDER)],
		["usb_export_preview", () => api.usbExportPreview("/Volumes/STICK", EMPTY_SELECTION, ORDER)],
		["export_to_usb", () => api.exportToUsb("/Volumes/STICK", EMPTY_SELECTION, ORDER)],
		["rekordbox_set_selection", () => api.setRekordboxSelection(EMPTY_SELECTION, ORDER)],
		["rekordbox_export", () => api.exportRekordbox(ORDER)],
		["jellyfin_plan", () => api.jellyfinPlan(1, ORDER)],
	])("%s", async (command, call) => {
		invoke.mockRejectedValueOnce(new Error("Only what is sent matters here."));
		await expect(call()).rejects.toThrow("Only what is sent");
		expect(invoke).toHaveBeenCalledWith(command, expect.objectContaining({ tagOrder: ORDER }));
	});
});

describe("tagOrderSchema", () => {
	it.each([
		["tags by path", ["genre", "genre/house"], true],
		["no tags", [], true],
		["a number among them", ["genre", 7], false],
		["one path alone", "genre", false],
		["nothing", null, false],
	])("%s", (_, sent, isOrder) => {
		expect(api.tagOrderSchema.safeParse(sent).success).toBe(isOrder);
	});
});
