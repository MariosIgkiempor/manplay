import { describe, expect, it, vi } from "vitest";
import type { Track } from "#/lib/api.ts";
import { movedAfter } from "#/lib/list-reorder.ts";
import { moved, withNext, withoutUpcoming } from "#/lib/queue.ts";
import { undoClearUpNext, undoMoveInPlaylist, undoMoveInQueue } from "#/lib/undo-entries.ts";

const playlist = vi.hoisted(() => ({ order: [] as number[] }));
vi.mock("#/lib/api.ts", async (original) => ({
	...(await original<typeof import("#/lib/api.ts")>()),
	moveInPlaylist: (_: number, ids: readonly number[], after: number | null) => {
		playlist.order = movedAfter(playlist.order, ids, after);
		return Promise.resolve();
	},
}));

const songs = (...ids: number[]) => ids.map((id) => ({ id }) as Track);

describe("undoClearUpNext", () => {
	it("is nothing when nothing waited", () => {
		expect(undoClearUpNext([], () => undefined)).toBeNull();
	});

	it("puts the songs back after the playing one, before any queued since", async () => {
		const before = songs(1, 2, 3, 4);
		let queue: readonly Track[] = [...withoutUpcoming(before, 1).queue, ...songs(9)];
		const entry = undoClearUpNext(before.slice(2), (back) => {
			queue = withNext(queue, 1, back);
		});
		expect(entry?.label).toBe("clearing 2 songs from Up next");
		await entry?.run();
		expect(queue.map((song) => song.id)).toEqual([1, 2, 3, 4, 9]);
	});
});

describe("undoMoveInPlaylist", () => {
	it("is nothing when no song moved", () => {
		expect(undoMoveInPlaylist(1, "Warm-up", [1, 2, 3], [])).toBeNull();
	});

	it.each([
		["one song moved down", [1], 3],
		["one song moved to the start", [4], null],
		["songs next to each other", [2, 3], 5],
		["songs apart, brought together", [1, 4], 2],
		["the first and the last", [1, 5], 3],
	] as const)("puts the playlist back as it was: %s", async (_, ids, after) => {
		const before = [1, 2, 3, 4, 5];
		playlist.order = movedAfter(before, ids, after);
		const entry = undoMoveInPlaylist(1, "Warm-up", before, ids);
		expect(entry?.label).toBe(`moving ${ids.length === 1 ? "1 song" : "2 songs"} in “Warm-up”`);
		await entry?.run();
		expect(playlist.order).toEqual(before);
	});
});

describe("undoMoveInQueue", () => {
	const titled = (id: number) => ({ id, title: `Song ${id}` }) as Track;
	const start = [1, 2, 3, 4, 5].map(titled);

	it.each([
		["nothing else changed: back where it was", 0, 0, [1, 2, 3, 4, 5]],
		["the queue played on past its old place: first of the waiting songs", 2, 2, [1, 3, 4, 2, 5]],
	] as const)("%s", async (_, playingAtMove, playingAtUndo, result) => {
		// Song 2 goes from the second place to the fourth.
		let state = moved(start, playingAtMove, 1, 3);
		const entry = undoMoveInQueue(
			titled(2),
			1,
			() => ({ ...state, index: playingAtUndo }),
			(from, to) => {
				state = moved(state.queue, playingAtUndo, from, to);
			},
		);
		expect(entry.label).toBe("moving “Song 2” in Up next");
		await entry.run();
		expect(state.queue.map((song) => song.id)).toEqual(result);
	});

	it("leaves the queue alone once the song has played", async () => {
		let moves = 0;
		const entry = undoMoveInQueue(
			titled(2),
			1,
			() => ({ queue: start, index: 3 }),
			() => {
				moves += 1;
			},
		);
		await entry.run();
		expect(moves).toBe(0);
	});
});
