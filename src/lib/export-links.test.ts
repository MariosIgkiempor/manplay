import { describe, expect, it } from "vitest";
import type { TargetRole } from "#/lib/api.ts";
import { exportRedirect } from "#/lib/export-links.ts";

const target = (id: number, role: TargetRole | null) => ({ id, role });
const REMOTE = target(1, "remoteLibrary");
const BACKUP = target(2, "backup");
const UNDECIDED = target(3, null);
const ALL = [REMOTE, BACKUP, UNDECIDED];

describe("exportRedirect", () => {
	it.each([
		{ rest: "", targets: ALL, to: { to: "/remote" } },
		{ rest: "/", targets: ALL, to: { to: "/remote" } },
		{ rest: "", targets: [], to: { to: "/remote" } },
		{ rest: "", targets: [BACKUP], to: { to: "/backups" } },
		{ rest: "", targets: [UNDECIDED], to: { to: "/backups" } },
		{ rest: "sync", targets: ALL, to: { to: "/remote" } },
		{ rest: "add", targets: ALL, to: { to: "/backups/add", search: {} } },
		{ rest: "usb", targets: ALL, to: { to: "/usb", search: {} } },
		{ rest: "rekordbox", targets: ALL, to: { to: "/rekordbox" } },
		{ rest: "nonsense", targets: ALL, to: { to: "/backups" } },
	])("sends /export/$rest to $to.to", ({ rest, targets, to }) => {
		expect(exportRedirect(rest, {}, targets)).toEqual(to);
	});

	it.each([
		{ rest: "1", what: "the Remote Library", to: { to: "/remote" } },
		{
			rest: "2",
			what: "a Backup",
			to: { to: "/backups/$targetId", params: { targetId: 2 } },
		},
		{
			rest: "3/",
			what: "one without a role",
			to: { to: "/backups/$targetId", params: { targetId: 3 } },
		},
		{ rest: "9", what: "one that is gone", to: { to: "/backups" } },
	])("sends /export/$rest, $what, to $to.to", ({ rest, to }) => {
		expect(exportRedirect(rest, {}, ALL)).toEqual(to);
	});

	it.each([
		{ rest: "1", search: { mode: "pull" }, to: { to: "/remote", search: { review: "pull" } } },
		{ rest: "1", search: { mode: "sideways" }, to: { to: "/remote" } },
		{
			rest: "sync",
			search: { mode: "push", ids: [1] },
			to: { to: "/remote", search: { review: "push" } },
		},
		{
			rest: "2",
			search: { mode: "pull" },
			to: { to: "/backups/$targetId", params: { targetId: 2 } },
		},
		{
			rest: "add",
			search: { service: "r2", restore: true },
			to: { to: "/backups/add", search: { service: "r2", restore: true } },
		},
		{ rest: "add", search: { service: "dropbox" }, to: { to: "/backups/add", search: {} } },
		{
			rest: "usb",
			search: { mount: "/Volumes/CDJ" },
			to: { to: "/usb", search: { mount: "/Volumes/CDJ" } },
		},
	])("keeps what $search asked for on /export/$rest", ({ rest, search, to }) => {
		expect(exportRedirect(rest, search, ALL)).toEqual(to);
	});
});
