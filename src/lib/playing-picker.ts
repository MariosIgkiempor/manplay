import type { Tag } from "#/lib/api.ts";
import { foldText } from "#/lib/compare-text.ts";
import type { OptionKey } from "#/lib/option-cursor.ts";
import { bestMatch, newTagOption, type TagOption, tagRows } from "#/lib/tag-options.ts";

/** A playlist the song joins. */
export interface PlaylistRow {
	kind: "playlist";
	key: OptionKey;
	name: string;
	/** Songs in it now. */
	count: number;
	pickable: true;
}

/** A playlist the pick would make. */
export interface NewPlaylistRow {
	kind: "newPlaylist";
	key: OptionKey;
	name: string;
	pickable: true;
}

/** One row in the picker: a playlist, or a tag the song gets. */
export type PickRow = PlaylistRow | NewPlaylistRow | TagOption;

/** At most this many playlists show; typing narrows them. */
export const PICK_LIMIT = 8;

const playlistKey = (name: string): OptionKey => `playlist:${name.toLowerCase()}`;

/**
 * The picker's rows for `query`: the playlists whose names hold it (any case, with or without
 * accents) cut to `PICK_LIMIT`, the tree of the tags it finds, then a row to create a playlist and
 * one to create a tag of that name, for whichever kind has no exact match. `start` is where the
 * cursor starts: the first playlist, else the closest tag.
 */
export function pickRows(
	query: string,
	playlists: readonly { name: string; trackCount: number }[],
	tags: readonly Tag[],
): { rows: PickRow[]; start: number } {
	const name = query.trim();
	const found = playlists
		.filter((p) => foldText(p.name).includes(foldText(name)))
		.slice(0, PICK_LIMIT)
		.map(
			(p): PlaylistRow => ({
				kind: "playlist",
				key: playlistKey(p.name),
				name: p.name,
				count: p.trackCount,
				pickable: true,
			}),
		);
	const known = playlists.some((p) => playlistKey(p.name) === playlistKey(name));
	const newPlaylist: NewPlaylistRow[] =
		name === "" || known
			? []
			: [{ kind: "newPlaylist", key: playlistKey(name), name, pickable: true }];
	const levels = tagRows(tags, query, () => true);
	const rows = [...found, ...levels, ...newPlaylist, ...newTagOption(tags, query)];
	const closest = bestMatch(levels, query);
	return { rows, start: found.length > 0 || closest < 0 ? 0 : closest };
}

/** Marks the playing song in the player bar, where the picker opens when the pointer is away. */
export const NOW_PLAYING_ATTRIBUTE = "data-now-playing";
