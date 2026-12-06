import { invoke } from "@tauri-apps/api/core";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({
	invoke: vi.fn(),
	convertFileSrc: (path: string, scheme = "asset") => `${scheme}://${path}`,
}));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn() }));

const {
	fileStateSchema,
	newSongsSchema,
	streamCacheUsageSchema,
	streamOnlyReportSchema,
	trackUrl,
} = await import("#/lib/api.ts");
const invoked = vi.mocked(invoke);

describe("fileStateSchema", () => {
	it.each(["here", "streamed"])("takes %s", (state) => {
		expect(fileStateSchema.parse(state)).toBe(state);
	});

	it.each([
		["another word", "cached"],
		["a different case", "Streamed"],
		["nothing", null],
	])("refuses %s", (_name, value) => {
		expect(fileStateSchema.safeParse(value).success).toBe(false);
	});
});

/** A backend that answers each command with the given value. */
function backend(answers: Record<string, unknown>) {
	invoked.mockReset();
	invoked.mockImplementation((command) => Promise.resolve(answers[command]));
}

describe("trackUrl", () => {
	beforeEach(() => backend({ local_audio_base: null }));

	it("plays a kept song from its file", async () => {
		const url = await trackUrl({ id: 1, path: "/music/a.mp3", fileState: "here" });
		expect(url).toBe("asset:///music/a.mp3");
		expect(invoked).not.toHaveBeenCalledWith("stream_source", expect.anything());
	});

	it("streams a streamed song from where the backend says", async () => {
		backend({ local_audio_base: null, stream_source: "remote:7/House/a.mp3" });
		const url = await trackUrl({ id: 2, path: "/music/House/a.mp3", fileState: "streamed" });
		expect(invoked).toHaveBeenCalledWith("stream_source", { trackId: 2 });
		expect(url).toBe("remote://7/House/a.mp3");
	});

	it("refuses an answer that is not a place", async () => {
		backend({ local_audio_base: null, stream_source: 42 });
		await expect(
			trackUrl({ id: 3, path: "/music/b.mp3", fileState: "streamed" }),
		).rejects.toThrow();
	});
});

describe("trackUrl where songs come from the server on this computer (Linux)", () => {
	const base = "http://127.0.0.1:4000/token";
	const kept = (path: string) => ({ id: 1, path, fileState: "here" as const });

	/** `trackUrl` from a fresh copy of the module, which asks for the server once and keeps it. */
	async function fresh(answers: Record<string, unknown>) {
		vi.resetModules();
		backend({ local_audio_base: base, ...answers });
		return (await import("#/lib/api.ts")).trackUrl;
	}

	it("plays a kept song's file from it", async () => {
		const url = await (await fresh({}))(kept("/music/Daft Punk/a&b.mp3"));
		expect(url).toBe(`${base}/file/%2Fmusic%2FDaft%20Punk%2Fa%26b.mp3`);
	});

	it("plays a song the webview cannot decode from it, decoded", async () => {
		const url = await (await fresh({ playback_needs_decoding: true }))(kept("/music/a.aiff"));
		expect(url).toBe(`${base}/pcm/%2Fmusic%2Fa.aiff`);
	});

	it("streams a streamed song through it", async () => {
		const url = await (await fresh({ stream_source: "remote:7/House/a.mp3" }))({
			id: 2,
			path: "/music/House/a.mp3",
			fileState: "streamed",
		});
		expect(url).toBe(`${base}/remote/7%2FHouse%2Fa.mp3`);
	});
});

describe("streamCacheUsageSchema", () => {
	it.each([
		["an empty cache", { used: 0, limit: 5_368_709_120 }],
		["a full one", { used: 5_368_709_120, limit: 5_368_709_120 }],
	])("takes %s", (_name, usage) => {
		expect(streamCacheUsageSchema.parse(usage)).toEqual(usage);
	});

	it.each([
		["a negative size", { used: -1, limit: 5_000_000_000 }],
		["no room at all", { used: 0, limit: 0 }],
		["a size that is not whole", { used: 1.5, limit: 5_000_000_000 }],
		["no limit", { used: 0 }],
	])("refuses %s", (_name, usage) => {
		expect(streamCacheUsageSchema.safeParse(usage).success).toBe(false);
	});
});

describe("newSongsSchema", () => {
	it.each(["stream", "download"])("takes %s", (choice) => {
		expect(newSongsSchema.parse(choice)).toBe(choice);
	});

	it.each([
		["another word", "keep"],
		["nothing", null],
	])("refuses %s", (_name, value) => {
		expect(newSongsSchema.safeParse(value).success).toBe(false);
	});
});

describe("streamOnlyReportSchema", () => {
	it("takes a report", () => {
		const report = { streamed: 3, keptByPlaylist: 1, notOnDestination: 0 };
		expect(streamOnlyReportSchema.parse(report)).toEqual(report);
	});

	it.each([
		["a negative count", { streamed: -1, keptByPlaylist: 0, notOnDestination: 0 }],
		["a missing count", { streamed: 1, keptByPlaylist: 0 }],
	])("refuses %s", (_name, report) => {
		expect(streamOnlyReportSchema.safeParse(report).success).toBe(false);
	});
});
