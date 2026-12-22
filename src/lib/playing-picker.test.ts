import { describe, expect, it } from "vitest";
import type { Tag } from "#/lib/api.ts";
import { PICK_LIMIT, type PickRow, pickRows } from "#/lib/playing-picker.ts";

const playlist = (name: string) => ({ name, trackCount: 3 });
const tag = (name: string, id: number): Tag => ({
	id,
	name,
	trackCount: 3,
	scope: "shared",
	hidden: false,
	held: false,
	exportName: null,
	icon: null,
	oneOf: false,
});
const PLAYLISTS = [playlist("Warm up"), playlist("Peak time")];
const TAGS = ["House", "House/Deep", "Techno"].map(tag);

const words = (row: PickRow) =>
	`${row.kind}:${row.kind === "level" ? row.node.name : row.name}${row.pickable ? "" : " (above)"}`;

describe("pickRows", () => {
	it.each([
		{
			query: "",
			rows: [
				"playlist:Warm up",
				"playlist:Peak time",
				"level:House",
				"level:House/Deep",
				"level:Techno",
			],
			start: 0,
		},
		{ query: "house", rows: ["level:House", "level:House/Deep", "newPlaylist:house"], start: 0 },
		{ query: "  HOUSE ", rows: ["level:House", "level:House/Deep", "newPlaylist:HOUSE"], start: 0 },
		{
			query: "deep",
			rows: ["level:House (above)", "level:House/Deep", "newPlaylist:deep", "new:deep"],
			start: 1,
		},
		{ query: "time", rows: ["playlist:Peak time", "newPlaylist:time", "new:time"], start: 0 },
		{ query: "warm up", rows: ["playlist:Warm up", "new:warm up"], start: 0 },
		{ query: "Disco", rows: ["newPlaylist:Disco", "new:Disco"], start: 0 },
	])("lists $query as $rows, from $start", ({ query, rows, start }) => {
		const picked = pickRows(query, PLAYLISTS, TAGS);
		expect(picked.rows.map(words)).toEqual(rows);
		expect(picked.start).toBe(start);
	});

	it("cuts the playlists to PICK_LIMIT, never the tags", () => {
		const names = Array.from({ length: PICK_LIMIT + 4 }, (_, i) => `Set ${i}`);
		const { rows } = pickRows("set", names.map(playlist), names.map(tag));
		expect(rows.filter((r) => r.kind === "playlist")).toHaveLength(PICK_LIMIT);
		expect(rows.filter((r) => r.kind === "level")).toHaveLength(names.length);
	});
});
