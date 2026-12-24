import { QueryClient, QueryObserver } from "@tanstack/react-query";
import { invoke } from "@tauri-apps/api/core";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { buildTracks } from "#/harness/fake-library.ts";
import type { Track } from "#/lib/api.ts";

vi.mock("@tauri-apps/api/core", () => ({
	invoke: vi.fn(),
	convertFileSrc: (path: string, scheme = "asset") => `${scheme}://${path}`,
}));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn() }));

const { listTracks, rescannedSchema } = await import("#/lib/api.ts");
const { readMusicFolder, refreshAfterScan } = await import("#/lib/queries.ts");
const invoked = vi.mocked(invoke);

const library = buildTracks();
const withoutTheLast = library.slice(0, -1);

/** A page that shows its songs, holding `held` of them, over a library that now has them all. */
function page(held: Track[] | undefined, songsChanged: boolean) {
	invoked.mockImplementation((command) => {
		const answers: Record<string, unknown> = {
			rescan_library: { songs: library.length, songsChanged },
			list_tracks: library,
		};
		return Promise.resolve(answers[command]);
	});
	const queryClient = new QueryClient();
	if (held !== undefined) {
		queryClient.setQueryData(["tracks"], held);
		new QueryObserver(queryClient, {
			queryKey: ["tracks"],
			queryFn: listTracks,
			staleTime: Number.POSITIVE_INFINITY,
		}).subscribe(() => undefined);
	}
	return queryClient;
}

const listReads = () => invoked.mock.calls.filter(([command]) => command === "list_tracks").length;

beforeEach(() => invoked.mockReset());

describe("a rescan of the music folder", () => {
	it.each([
		["nothing changed", library, false, 0, { added: 0, gone: 0 }],
		["a song came", withoutTheLast, true, 1, { added: 1, gone: 0 }],
		["a song changed", library, true, 1, { added: 0, gone: 0 }],
	])("reads the songs again only when they changed: %s", async (_name, held, changed, reads, change) => {
		const queryClient = page([...held], changed);
		const result = await readMusicFolder(queryClient, "changed");
		await refreshAfterScan(queryClient, result);
		expect(result).toEqual({ songs: library.length, change, songsStale: false });
		expect(listReads()).toBe(reads);
		expect(queryClient.getQueryData<Track[]>(["tracks"])).toHaveLength(library.length);
	});

	it.each([
		true,
		false,
	])("at launch, before a list was read, says whether it is stale: %s", async (changed) => {
		const result = await readMusicFolder(page(undefined, changed), "changed");
		expect(result).toEqual({ songs: library.length, change: null, songsStale: changed });
	});

	it("says a list that failed to load is stale, whatever the scan found", async () => {
		const queryClient = page(undefined, false);
		await queryClient
			.fetchQuery({ queryKey: ["tracks"], queryFn: () => Promise.reject(new Error("unread")) })
			.catch(() => undefined);
		const result = await readMusicFolder(queryClient, "changed");
		expect(result).toEqual({ songs: library.length, change: null, songsStale: true });
	});

	it("reads the other lists again even when no song changed", async () => {
		const queryClient = page([...library], false);
		const refreshed = vi.spyOn(queryClient, "invalidateQueries");
		await refreshAfterScan(queryClient, await readMusicFolder(queryClient, "changed"));
		expect(refreshed.mock.calls.map(([filters]) => filters?.queryKey?.[0])).toEqual([
			"library-root",
			"library-home",
			"library-status",
			"playlists",
			"tags",
		]);
	});
});

describe("rescannedSchema", () => {
	it("takes what the backend sends", () => {
		const sent = { songs: 3, songsChanged: true };
		expect(rescannedSchema.parse(sent)).toEqual(sent);
	});

	it.each([
		["the count alone, as before", 3],
		["no word on changes", { songs: 3 }],
		["a count that is no whole number", { songs: 1.5, songsChanged: true }],
		["a word for the flag", { songs: 3, songsChanged: "yes" }],
	])("refuses %s", (_name, value) => {
		expect(rescannedSchema.safeParse(value).success).toBe(false);
	});
});
