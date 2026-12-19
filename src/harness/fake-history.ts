import type { EditHistoryEntry, SmartListing, Tag, Track } from "#/lib/api.ts";
import { type FakePlaylist, NOW } from "./fake-library.ts";
import { HERE_DEVICE } from "./fake-places.ts";

/** What the tutorial's chapters left in the library, which its History page tells back. */
export interface TutorialEdits {
	tracks: readonly Track[];
	tags: readonly Tag[];
	playlists: readonly FakePlaylist[];
	smart: readonly SmartListing[];
	/** What a song's title, artist and album were before the clean-up fixed them, by id. */
	tagsBeforeFix: ReadonlyMap<number, Pick<Track, "title" | "artist" | "album">>;
	/** Where beat 1 sits in each song whose grid was set, by id. */
	firstBeats: ReadonlyMap<number, number>;
}

type Draft = Omit<EditHistoryEntry, "n">;

/** An edit as this device made it, `secondsAgo` before now. */
type Edit = Omit<EditHistoryEntry, "n" | "at" | "device" | "batch" | "setting">;

const songOf = (track: Track) => ({
	audioFp: `fp-${track.id}`,
	trackId: track.id,
	title: track.title,
	artist: track.artist,
});

const made = (secondsAgo: number, edit: Edit): Draft => ({
	...edit,
	at: NOW - secondsAgo,
	device: HERE_DEVICE,
	batch: null,
	setting: null,
});

const tagFixes = (edits: TutorialEdits): Draft[] =>
	edits.tracks.flatMap((track) => {
		const before = edits.tagsBeforeFix.get(track.id);
		return before === undefined
			? []
			: (["title", "artist", "album"] as const).map((field, offset) =>
					made(5000 - offset, {
						kind: "song_tags",
						item: `fp-${track.id}`,
						itemName: null,
						song: songOf(track),
						field,
						value: track[field],
						previous: before[field] === "" ? null : before[field],
					}),
				);
	});

const tagWork = (edits: TutorialEdits): Draft[] =>
	edits.tags.flatMap((tag) => [
		made(4000, {
			kind: "tag",
			item: `tag-${tag.id}`,
			itemName: tag.name,
			song: null,
			field: "name",
			value: tag.name,
			previous: null,
		}),
		...edits.tracks
			.filter((track) => track.tags.includes(tag.name))
			.map((track) =>
				made(3900, {
					kind: "track_tag",
					item: `tag-${tag.id}/fp-${track.id}`,
					itemName: tag.name,
					song: songOf(track),
					field: "present",
					value: true,
					previous: null,
				}),
			),
	]);

const playlistWork = (edits: TutorialEdits): Draft[] => {
	const byId = new Map(edits.tracks.map((track) => [track.id, track]));
	return edits.playlists.flatMap(({ playlist, trackIds }) => [
		made(3800, {
			kind: "playlist",
			item: `pl-${playlist.id}`,
			itemName: playlist.name,
			song: null,
			field: "name",
			value: playlist.name,
			previous: null,
		}),
		...trackIds
			.flatMap((id) => byId.get(id) ?? [])
			.map((track) =>
				made(3700, {
					kind: "playlist_track",
					item: `pl-${playlist.id}/fp-${track.id}`,
					itemName: playlist.name,
					song: songOf(track),
					field: "present",
					value: true,
					previous: null,
				}),
			),
	]);
};

const smartWork = (edits: TutorialEdits): Draft[] =>
	edits.smart.map((smart) =>
		made(3600, {
			kind: "smart_playlist",
			item: `smart-${smart.id}`,
			itemName: smart.name,
			song: null,
			field: "rules",
			value: smart.rules,
			previous: null,
		}),
	);

const gridWork = (edits: TutorialEdits): Draft[] =>
	edits.tracks.flatMap((track) => {
		const firstBeat = edits.firstBeats.get(track.id);
		if (firstBeat === undefined) {
			return [];
		}
		const analysis = {
			kind: "analysis",
			item: `fp-${track.id}`,
			itemName: null,
			song: songOf(track),
		} as const;
		return [
			made(1001, { ...analysis, field: "grid_edited", value: true, previous: false }),
			made(1000, { ...analysis, field: "first_beat", value: firstBeat, previous: null }),
		];
	});

/**
 * The shared library's edit history as the tutorial's own work wrote it, newest first: the tags
 * fixed, the tag and playlists made and filled, the grid set. Nothing else, so each line on the
 * History page is something the user did.
 */
export function buildTutorialEditHistory(edits: TutorialEdits): EditHistoryEntry[] {
	const drafts = [
		...tagFixes(edits),
		...tagWork(edits),
		...playlistWork(edits),
		...smartWork(edits),
		...gridWork(edits),
	].sort((a, b) => b.at - a.at);
	return drafts.map((entry, index) => ({ ...entry, n: drafts.length - index }));
}
