import { describe, expect, it } from "vitest";
import type { Track } from "#/lib/api.ts";
import { isPlayedFrom } from "#/lib/played-from.ts";

const songs = (...ids: number[]) => ids.map((id) => ({ id }) as Track);

describe("isPlayedFrom", () => {
	it.each<{ what: string; playing: number | null; queue: number[]; of: number[]; on: boolean }>([
		{ what: "nothing on", playing: null, queue: [], of: [1, 2], on: false },
		{ what: "its songs in order", playing: 1, queue: [1, 2], of: [1, 2], on: true },
		{ what: "its songs shuffled", playing: 2, queue: [2, 1], of: [1, 2], on: true },
		{
			what: "one of its songs, from the library",
			playing: 1,
			queue: [1, 2, 3],
			of: [1, 2],
			on: false,
		},
		{ what: "another song", playing: 3, queue: [3], of: [1, 2], on: false },
		{
			what: "the song itself, from a longer list",
			playing: 2,
			queue: [1, 2, 3],
			of: [2],
			on: true,
		},
	])("is $on for $what", ({ playing, queue, of, on }) => {
		const current = playing === null ? null : (songs(playing)[0] ?? null);
		expect(isPlayedFrom({ current, queue: songs(...queue) }, songs(...of))).toBe(on);
	});
});
