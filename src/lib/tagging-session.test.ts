import { describe, expect, it } from "vitest";
import type { Track } from "#/lib/api.ts";
import type { Cue } from "#/lib/cues.ts";
import { PREVIEW_SHARE, previewPoint, sessionProgress } from "#/lib/tagging-session.ts";

const cue = (slot: number | null, start: number): Cue => ({
	slot,
	start,
	name: "",
	color: "",
	main: false,
});

describe("previewPoint", () => {
	it("starts at hot cue A", () => {
		expect(previewPoint([cue(2, 30), cue(0, 64), cue(null, 10)], 300)).toBe(64);
	});

	it("takes the next pad set when A is not", () => {
		expect(previewPoint([cue(3, 90), cue(1, 45)], 300)).toBe(45);
	});

	it("starts a third in without a hot cue", () => {
		expect(previewPoint([cue(null, 12)], 300)).toBe(300 * PREVIEW_SHARE);
	});

	it("skips a hot cue at the very start or past the end", () => {
		expect(previewPoint([cue(0, 0), cue(1, 400), cue(2, 70)], 300)).toBe(70);
	});

	it("waits for a length", () => {
		expect(previewPoint([cue(0, 64)], 0)).toBeNull();
		expect(previewPoint([], Number.NaN)).toBeNull();
	});
});

describe("sessionProgress", () => {
	const song = (id: number) => ({ id }) as Track;
	const queue = [song(1), song(2), song(9), song(3)];
	const session = { ids: [1, 2, 3] };

	it("counts the session's songs around the playing one", () => {
		expect(sessionProgress(session, queue, 1)).toEqual({ at: 2, total: 3, left: 1 });
		expect(sessionProgress(session, queue, 3)).toEqual({ at: 3, total: 3, left: 0 });
	});

	it("is null while a song outside the session plays", () => {
		expect(sessionProgress(session, queue, 2)).toBeNull();
		expect(sessionProgress(session, [], 0)).toBeNull();
	});
});
