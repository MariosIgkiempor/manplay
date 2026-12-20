import { describe, expect, it } from "vitest";
import type { Track } from "#/lib/api.ts";
import { withNext, withoutUpcoming } from "#/lib/queue.ts";
import { undoClearUpNext } from "#/lib/undo-entries.ts";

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
