import { describe, expect, it } from "vitest";
import {
	addSearchSchema,
	folderParamsSchema,
	historySearchSchema,
	remoteAddressSchema,
	remoteAddSearchSchema,
	remoteSearchSchema,
	targetParamsSchema,
	usbSearchSchema,
} from "#/lib/place-routes.ts";

describe("folderParamsSchema", () => {
	it.each([
		{ raw: "1", folderId: 1 },
		{ raw: "42", folderId: 42 },
	])("reads $raw", ({ raw, folderId }) => {
		expect(folderParamsSchema.parse({ folderId: raw })).toEqual({ folderId });
	});

	it.each(["0", "-1", "2.5", "downloads", ""])("refuses %j", (raw) => {
		expect(folderParamsSchema.safeParse({ folderId: raw }).success).toBe(false);
	});
});

describe("targetParamsSchema", () => {
	it.each([
		{ raw: "7", targetId: 7 },
		{ raw: "12345", targetId: 12345 },
	])("reads $raw", ({ raw, targetId }) => {
		expect(targetParamsSchema.parse({ targetId: raw })).toEqual({ targetId });
	});

	it.each(["0", "-3", "1.5", "abc", ""])("refuses %j", (raw) => {
		expect(targetParamsSchema.safeParse({ targetId: raw }).success).toBe(false);
	});
});

describe("usbSearchSchema", () => {
	it.each(["/Volumes/CDJ", "E:\\", "/Volumes/With Space/x"])("keeps the mount %j", (mount) => {
		expect(usbSearchSchema.parse({ mount })).toEqual({ mount });
	});

	it("allows no mount, for every drive plugged in or the drive picked on a phone", () => {
		expect(usbSearchSchema.parse({})).toEqual({});
	});

	it.each([{ mount: "" }, { mount: 3 }])("refuses %j", (raw) => {
		expect(usbSearchSchema.safeParse(raw).success).toBe(false);
	});

	it("keeps the tab and the list whose songs show", () => {
		const search = { mount: "/Volumes/CDJ", tab: "export", list: "tag:genre/house" };
		expect(usbSearchSchema.parse(search)).toEqual(search);
	});

	it.each([
		{ tab: "review" },
		{ tab: 1 },
		{ list: "" },
		{ list: 3 },
	])("opens the drive's page without %j, which no page has", (raw) => {
		expect(usbSearchSchema.parse({ mount: "/Volumes/CDJ", ...raw })).toEqual({
			mount: "/Volumes/CDJ",
		});
	});
});

describe("addSearchSchema", () => {
	it.each([
		{ raw: {}, service: undefined },
		{ raw: { service: "r2" }, service: "r2" },
		{ raw: { service: "tailscale" }, service: "tailscale" },
		{ raw: { service: "usb" }, service: undefined },
		{ raw: { service: "rekordbox" }, service: undefined },
		{ raw: { service: "dropbox" }, service: undefined },
		{ raw: { service: 4 }, service: undefined },
	])("reads $raw as $service", ({ raw, service }) => {
		expect(addSearchSchema.parse(raw).service).toBe(service);
	});

	it.each([
		{ raw: {}, restore: undefined },
		{ raw: { restore: true }, restore: true },
		{ raw: { restore: "yes" }, restore: undefined },
	])("reads $raw as restoring: $restore", ({ raw, restore }) => {
		expect(addSearchSchema.parse(raw).restore).toBe(restore);
	});
});

describe("remoteSearchSchema", () => {
	it.each([
		{ raw: {}, expected: { tab: undefined, review: undefined } },
		{ raw: { tab: "members" }, expected: { tab: "members", review: undefined } },
		{ raw: { tab: "settings" }, expected: { tab: "settings", review: undefined } },
		{ raw: { tab: "history" }, expected: { tab: undefined, review: undefined } },
		{ raw: { tab: "clashes" }, expected: { tab: undefined, review: undefined } },
		{ raw: { review: "both" }, expected: { tab: undefined, review: "both" } },
		{ raw: { review: "pull" }, expected: { tab: undefined, review: "pull" } },
		{ raw: { review: "push" }, expected: { tab: undefined, review: "push" } },
		{ raw: { review: "sideways" }, expected: { tab: undefined, review: undefined } },
		{ raw: { review: 2 }, expected: { tab: undefined, review: undefined } },
	])("reads $raw", ({ raw, expected }) => {
		expect(remoteSearchSchema.parse(raw)).toEqual(expected);
	});
});

describe("remoteAddressSchema", () => {
	it.each([
		{ raw: { tab: "history", view: "files" }, expected: { tab: "history", view: "files" } },
		{ raw: { tab: "history", kind: "cues" }, expected: { tab: "history", kind: "cues" } },
		{ raw: { tab: "members", view: "files" }, expected: { tab: "members" } },
		{ raw: { view: "edits" }, expected: {} },
		{ raw: { review: "pull" }, expected: { review: "pull" } },
	])("reads $raw the same however often", ({ raw, expected }) => {
		const once = remoteAddressSchema.parse(raw);
		expect(once).toEqual(expected);
		expect(remoteAddressSchema.parse(once)).toEqual(expected);
	});
});

describe("historySearchSchema", () => {
	it.each([
		{ raw: {}, expected: {} },
		{ raw: { view: "files" }, expected: { view: "files" } },
		{ raw: { view: "songs" }, expected: {} },
		{ raw: { kind: "cues", device: "dev-1" }, expected: { kind: "cues", device: "dev-1" } },
		{ raw: { kind: "nothing", device: "" }, expected: {} },
	])("reads $raw", ({ raw, expected }) => {
		expect(historySearchSchema.parse(raw)).toEqual(expected);
	});
});

describe("remoteAddSearchSchema", () => {
	it.each([
		{ raw: {}, expected: { intent: "start", service: undefined } },
		{ raw: { intent: "join" }, expected: { intent: "join", service: undefined } },
		{ raw: { intent: "join", service: "r2" }, expected: { intent: "join", service: "r2" } },
		{ raw: { intent: "sell" }, expected: { intent: "start", service: undefined } },
		{ raw: { service: "dropbox" }, expected: { intent: "start", service: undefined } },
	])("reads $raw", ({ raw, expected }) => {
		expect(remoteAddSearchSchema.parse(raw)).toEqual(expected);
	});
});
