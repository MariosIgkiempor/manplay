import { describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(), convertFileSrc: (p: string) => p }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn() }));

const { targetSchema, targetShortName } = await import("#/lib/api.ts");

/** A destination as `list_sync_targets` sends it (`db::SyncTarget`). */
const NAS = {
	id: 1,
	tailnet: "tail1234.ts.net",
	machine: "studio-nas",
	path: ["Music", "DJ Library"],
	service: { kind: "tailscale", tailnet: "tail1234.ts.net", machine: "studio-nas" },
	syncedTracks: 4,
	role: "remoteLibrary",
	libraryName: "Booth Library",
};

const BUCKET = {
	...NAS,
	id: 2,
	tailnet: "r2:4f1c9a",
	machine: "manplay-backup",
	path: [],
	service: { kind: "r2", account: "4f1c9a", bucket: "manplay-backup" },
	role: "backup",
	libraryName: null,
};

describe("targetSchema", () => {
	it.each([
		["the Remote Library on Tailscale", NAS],
		["a Backup on R2", BUCKET],
		["one whose use is not chosen yet", { ...NAS, role: null, libraryName: null }],
	])("takes %s", (_name, payload) => {
		expect(targetSchema.parse(payload)).toEqual(payload);
	});

	it.each([
		["no role at all", { ...NAS, role: undefined }],
		["the old flag in place of a role", { ...NAS, role: undefined, libsync: true }],
		["a role it does not know", { ...NAS, role: "filesOnly" }],
		["no service", { ...NAS, service: undefined }],
		["a service it does not know", { ...NAS, service: { kind: "local", path: "/Volumes/x" } }],
		["R2 without its bucket", { ...BUCKET, service: { kind: "r2", account: "4f1c9a" } }],
		["Tailscale without its machine", { ...NAS, service: { kind: "tailscale", tailnet: "t" } }],
	])("refuses %s", (_name, payload) => {
		expect(targetSchema.safeParse(payload).success).toBe(false);
	});
});

describe("targetShortName", () => {
	it.each([
		["a Tailscale folder by its own name", NAS, "DJ Library"],
		["a Tailscale share root by its machine", { ...NAS, path: [] }, "studio-nas"],
		["an R2 bucket by its name", { ...BUCKET, path: ["library"] }, "manplay-backup"],
	])("names %s", (_name, payload, want) => {
		expect(targetShortName(targetSchema.parse(payload))).toBe(want);
	});
});
