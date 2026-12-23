import type { EditHistoryEntry, Track } from "#/lib/api.ts";
import { DAY, NOW } from "./fake-library.ts";
import { LIBRARY_CHANGES } from "./fake-places.ts";

export const HERE_DEVICE = { id: "dev-macbook", name: "MacBook", here: true };
const STUDIO_DEVICE = { id: "dev-studio", name: "studio-mac", here: false };

type Edit = Pick<EditHistoryEntry, "kind" | "field" | "value" | "previous"> &
	Partial<Pick<EditHistoryEntry, "item" | "itemName" | "song" | "setting">>;

const songOf = (track: Track) => ({
	audioFp: `fp-${track.id}`,
	trackId: track.id,
	title: track.title,
	artist: track.artist,
});

/** An edit to a song itself: its tags, analysis, cues or file. */
const songEdit = (track: Track, kind: string, field: string, previous: unknown, value: unknown) =>
	({ kind, item: `fp-${track.id}`, song: songOf(track), field, previous, value }) satisfies Edit;

/** A song put in, or taken out of, a tag or playlist. */
const membership = (
	track: Track,
	kind: "track_tag" | "playlist_track",
	itemName: string,
	present: boolean,
) =>
	({
		kind,
		item: `${itemName}/fp-${track.id}`,
		itemName,
		song: songOf(track),
		field: "present",
		previous: present ? null : true,
		value: present,
	}) satisfies Edit;

const itemEdit = (
	kind: "tag" | "playlist",
	itemName: string,
	field: string,
	previous: unknown,
	value: unknown,
) => ({ kind, item: itemName, itemName, field, previous, value }) satisfies Edit;

/** What this device's owner did in `weeks` before that, a little on most days. */
function olderEdits(tracks: readonly Track[], weeks: number): [at: number, edits: Edit[]][] {
	return Array.from({ length: weeks * 3 }, (_, i) => {
		const some = tracks.filter((track) => track.id % 7 === i % 7).slice(0, 5);
		return [
			NOW - (12 + Math.floor((i * 7) / 3)) * DAY - i * 611,
			[
				...some.map((track) => songEdit(track, "song_tags", "year", null, `${2000 + (i % 24)}`)),
				...some.slice(0, 1).map((track) => songEdit(track, "analysis", "bpm", 120, 120.5 + i)),
			],
		];
	});
}

/**
 * 90 days of edits to the library, newest first: this device's tag edits, BPM fixes, cues and
 * playlist work, and what the syncs from the studio machine brought in (`LIBRARY_CHANGES`).
 */
export function buildEditHistory(tracks: readonly Track[]): EditHistoryEntry[] {
	const [friday, second] = LIBRARY_CHANGES;
	const [first, ...others] = tracks;
	if (first === undefined || friday === undefined || second === undefined) {
		return [];
	}
	const [fixed = first, moved = first, ...rest] = others;
	const out: EditHistoryEntry[] = [];
	const push = (
		at: number,
		edits: readonly Edit[],
		{
			device = HERE_DEVICE,
			batch = null,
		}: Partial<Pick<EditHistoryEntry, "device" | "batch">> = {},
	) => {
		for (const [i, edit] of edits.entries()) {
			out.push({
				item: "",
				itemName: null,
				song: null,
				setting: null,
				...edit,
				n: 0,
				at: batch === null ? at - i : at,
				device,
				batch,
			});
		}
	};
	push(
		friday.at,
		[
			itemEdit("playlist", "Friday warmup", "name", null, "Friday warmup"),
			...tracks
				.slice(0, 6)
				.map((track) => membership(track, "playlist_track", "Friday warmup", true)),
		],
		{ device: STUDIO_DEVICE, batch: friday.id },
	);
	push(NOW - 3600, [
		songEdit(first, "song_tags", "genre", "House", "Deep House"),
		songEdit(first, "song_tags", "title", `${first.title} (Original Mix)`, first.title),
		...rest
			.slice(0, 12)
			.map((track) => songEdit(track, "song_tags", "label", null, "Low Tide Records")),
	]);
	push(
		second.at,
		[
			{
				...{ kind: "library_setting", item: "key_format", field: "value" },
				previous: "musical",
				value: "camelot",
				setting: { label: "Key notation", from: "Musical", to: "Camelot", tone: "change" },
			},
			itemEdit("playlist", "Closing", "name", "Last hour", "Closing"),
			itemEdit("tag", "Energy/Low", "_delete", null, true),
			songEdit(fixed, "song_tags", "cover", null, "4be1"),
		],
		{ device: STUDIO_DEVICE, batch: second.id },
	);
	push(NOW - 2 * DAY - 900, [
		songEdit(fixed, "analysis", "bpm", 62, 124),
		songEdit(fixed, "analysis", "bpm_hand", false, true),
		songEdit(fixed, "analysis", "key", "4A", "8A"),
		songEdit(fixed, "cues", "pad_0", null, { start: 16.2, name: "Intro", color: "#28e214" }),
		songEdit(
			fixed,
			"cues",
			"pad_1",
			{ start: 96.1, name: "Drop", color: "#e62828" },
			{ start: 97, name: "Drop", color: "#e62828" },
		),
	]);
	push(NOW - 5 * DAY, [
		membership(moved, "track_tag", "Peak", false),
		songEdit(
			moved,
			"file",
			"path",
			`Downloads/${moved.title}.mp3`,
			`Artists/${moved.artist}/${moved.title}.mp3`,
		),
	]);
	push(NOW - 9 * DAY, [itemEdit("tag", "Peak", "name", "Peak time", "Peak")]);
	for (const [at, edits] of olderEdits(tracks, 11)) {
		push(at, edits);
	}
	out.sort((a, b) => b.at - a.at);
	return out.map((entry, index) => ({ ...entry, n: out.length - index }));
}
