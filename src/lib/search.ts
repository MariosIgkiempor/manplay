import type { Playlist, RuleRow, SmartRules, Tag, Track } from "#/lib/api.ts";
import { foldText } from "#/lib/compare-text.ts";
import { asks, type Match, matchJoined, matchRow } from "#/lib/filter-rules.ts";
import { splitNames } from "#/lib/names.ts";
import { listWords, type Part, PLAIN_WORDING, rowParts, type Wording } from "#/lib/smart-rules.ts";

/**
 * Rows only a search has: they name things of this library or this device that a smart playlist
 * cannot store. Each picks any of its entries.
 */
export type SearchOnlyRow =
	| { kind: "songs"; songs: readonly { id: number; title: string }[] }
	| { kind: "playlists"; playlists: readonly { id: number; name: string }[] }
	/** Songs of the Remote Library that play from a file on this device (`on-device.ts`). */
	| { kind: "onDevice" };

export type SearchRow = RuleRow | SearchOnlyRow;

/** A search's filters: the rules a smart playlist has, and rows only a search has. */
export interface SearchRules {
	match: Match;
	rows: readonly SearchRow[];
}

export const NO_SEARCH: SearchRules = { match: "all", rows: [] };

/** The songs kept on this device. */
export const ON_DEVICE_SEARCH: SearchRules = { match: "all", rows: [{ kind: "onDevice" }] };

export function isRuleRow(row: SearchRow): row is RuleRow {
	return row.kind !== "songs" && row.kind !== "playlists" && row.kind !== "onDevice";
}

/** The search as a smart playlist's rules; null while it has a row only a search has. */
export function storableRules(search: SearchRules): SmartRules | null {
	const rows = search.rows.filter(isRuleRow);
	return rows.length === search.rows.length ? { match: search.match, rows } : null;
}

/**
 * The songs on this device, while the library is a Remote Library kept on a remote place; null
 * otherwise, and then "On this device" is never offered and finds nothing.
 */
export type OnDeviceIds = ReadonlySet<number> | null;

export type PlaylistMembers = ReadonlyMap<number, ReadonlySet<number>>;

/** Whether a row asks anything: one emptied of its entries is left out. */
export function searchRowAsks(row: SearchRow): boolean {
	switch (row.kind) {
		case "songs":
			return row.songs.length > 0;
		case "playlists":
			return row.playlists.length > 0;
		case "onDevice":
			return true;
		default:
			return asks(row);
	}
}

function matchSearchRow(
	row: SearchRow,
	t: Track,
	members: PlaylistMembers,
	onDevice: OnDeviceIds,
	now: number,
): boolean {
	switch (row.kind) {
		case "songs":
			return row.songs.some((s) => s.id === t.id);
		case "playlists":
			return row.playlists.some((p) => members.get(p.id)?.has(t.id) ?? false);
		case "onDevice":
			return onDevice?.has(t.id) ?? false;
		default:
			return matchRow(row, t, now);
	}
}

/** Tracks matching the typed text (title, artist or album) and the rows, joined by `match`. */
export function filterTracks(
	tracks: readonly Track[],
	search: SearchRules,
	text: string,
	members: PlaylistMembers,
	onDevice: OnDeviceIds,
	now: number = Math.floor(Date.now() / 1000),
): Track[] {
	const q = foldText(text.trim());
	return tracks.filter(
		(t) =>
			(q === "" || foldText(`${t.title} ${t.artist} ${t.album}`).includes(q)) &&
			matchJoined(search.match, search.rows, searchRowAsks, (row) =>
				matchSearchRow(row, t, members, onDevice, now),
			),
	);
}

/** A search row in words, for its chip. */
export function searchRowParts(row: SearchRow, wording: Wording = PLAIN_WORDING): Part[] {
	switch (row.kind) {
		case "songs":
			return row.songs.length > 0
				? [
						{
							text: listWords(
								row.songs.map((s) => s.title),
								"or",
							),
						},
					]
				: [];
		case "playlists":
			return row.playlists.length > 0
				? [
						{
							text: `in ${listWords(
								row.playlists.map((p) => p.name),
								"or",
							)}`,
						},
					]
				: [];
		case "onDevice":
			return [{ text: "on this device" }];
		default:
			return rowParts(row, wording);
	}
}

// ---- the palette ------------------------------------------------------------------

/** What a palette entry adds to the search. */
export type Pick =
	| { kind: "artist"; name: string }
	| { kind: "song"; id: number; title: string }
	| { kind: "playlist"; id: number; name: string }
	| { kind: "tag"; name: string }
	/** Songs carrying no library tag at all. */
	| { kind: "untagged" }
	| { kind: "onDevice" };

export function pickKey(p: Pick): string {
	switch (p.kind) {
		case "artist":
		case "tag":
			return `${p.kind}:${p.name}`;
		case "song":
		case "playlist":
			return `${p.kind}:${p.id}`;
		default:
			return p.kind;
	}
}

const sameName = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/**
 * The search with `start` added, or with the first row `grow` takes grown: picks of one kind are
 * alternatives, so a second artist joins the first one's row. `grow` gives null when the row has
 * the pick already, and the search comes back unchanged.
 */
function addToRow(
	search: SearchRules,
	grow: (row: SearchRow) => SearchRow | null | undefined,
	start: SearchRow,
): SearchRules {
	for (const [at, row] of search.rows.entries()) {
		const grown = grow(row);
		if (grown === null) {
			return search;
		}
		if (grown !== undefined) {
			return { ...search, rows: search.rows.map((r, i) => (i === at ? grown : r)) };
		}
	}
	return { ...search, rows: [...search.rows, start] };
}

/**
 * The search with a palette entry added: a tag or an artist joins the first row that has any of
 * its kind, songs and playlists theirs, "No tags" and "On this device" are rows of their own. The
 * same object when the search has it already.
 */
export function addPick(search: SearchRules, pick: Pick): SearchRules {
	switch (pick.kind) {
		case "tag":
			return addToRow(
				search,
				(row) =>
					row.kind === "tags" && row.match === "any"
						? row.tags.some((t) => sameName(t, pick.name))
							? null
							: { ...row, tags: [...row.tags, pick.name] }
						: undefined,
				{ kind: "tags", match: "any", tags: [pick.name], tagOnly: [] },
			);
		case "artist":
			return addToRow(
				search,
				(row) =>
					row.kind === "names" && row.field === "artist" && !row.not
						? row.names.some((n) => sameName(n, pick.name))
							? null
							: { ...row, names: [...row.names, pick.name] }
						: undefined,
				{ kind: "names", field: "artist", names: [pick.name], not: false },
			);
		case "song": {
			const song = { id: pick.id, title: pick.title };
			return addToRow(
				search,
				(row) =>
					row.kind === "songs"
						? row.songs.some((s) => s.id === pick.id)
							? null
							: { ...row, songs: [...row.songs, song] }
						: undefined,
				{ kind: "songs", songs: [song] },
			);
		}
		case "playlist": {
			const playlist = { id: pick.id, name: pick.name };
			return addToRow(
				search,
				(row) =>
					row.kind === "playlists"
						? row.playlists.some((p) => p.id === pick.id)
							? null
							: { ...row, playlists: [...row.playlists, playlist] }
						: undefined,
				{ kind: "playlists", playlists: [playlist] },
			);
		}
		case "untagged":
			return addToRow(
				search,
				(row) => (row.kind === "empty" && row.field === "tags" && row.empty ? null : undefined),
				{ kind: "empty", field: "tags", empty: true },
			);
		case "onDevice":
			return addToRow(search, (row) => (row.kind === "onDevice" ? null : undefined), {
				kind: "onDevice",
			});
	}
}

export interface Suggestion {
	pick: Pick;
	label: string;
	/** Secondary text, e.g. the artist of a song or a track count. */
	hint: string;
}

export interface SuggestionGroup {
	title: string;
	items: Suggestion[];
}

/** Words that find "No tags" when typed. */
const UNTAGGED_WORDS = ["no tags", "untagged", "without tags"];

/** Words that find "On this device" when typed. */
const ON_DEVICE_WORDS = ["on this device", "downloaded", "offline", "kept"];

const LIMIT = 5;

const songCount = (n: number): string => `${n} song${n === 1 ? "" : "s"}`;

/**
 * Palette entries for `query`, grouped. With nothing typed only playlists and tags are offered
 * (there are too many artists and songs to list). Entries the search has already are left out.
 */
export function suggest(
	query: string,
	tracks: readonly Track[],
	playlists: readonly Playlist[],
	tags: readonly Tag[],
	search: SearchRules,
	onDevice: OnDeviceIds,
): SuggestionGroup[] {
	const q = foldText(query.trim());
	const has = (s: string) => q === "" || foldText(s).includes(q);
	const fresh = (s: Suggestion) => addPick(search, s.pick) !== search;

	const artists = new Map<string, number>();
	for (const t of tracks) {
		for (const name of splitNames(t.artist)) {
			artists.set(name, (artists.get(name) ?? 0) + 1);
		}
	}
	const groups: SuggestionGroup[] = [];
	if (q !== "") {
		groups.push({
			title: "Artists",
			items: [...artists]
				.filter(([name]) => name !== "" && has(name))
				.map(
					([name, n]): Suggestion => ({
						pick: { kind: "artist", name },
						label: name,
						hint: songCount(n),
					}),
				)
				.filter(fresh)
				.slice(0, LIMIT),
		});
		groups.push({
			title: "Songs",
			items: tracks
				.filter((t) => has(t.title))
				.map(
					(t): Suggestion => ({
						pick: { kind: "song", id: t.id, title: t.title },
						label: t.title,
						hint: t.artist,
					}),
				)
				.filter(fresh)
				.slice(0, LIMIT),
		});
	}
	groups.push({
		title: "Playlists",
		items: playlists
			.filter((p) => has(p.name))
			.map(
				(p): Suggestion => ({
					pick: { kind: "playlist", id: p.id, name: p.name },
					label: p.name,
					hint: songCount(p.trackCount),
				}),
			)
			.filter(fresh)
			.slice(0, LIMIT),
	});
	const untaggedCount = tracks.filter((t) => t.tags.length === 0).length;
	const untagged: Suggestion[] =
		untaggedCount > 0 && (q === "" || UNTAGGED_WORDS.some((w) => w.includes(q)))
			? [{ pick: { kind: "untagged" }, label: "No tags", hint: songCount(untaggedCount) }]
			: [];
	groups.push({
		title: "Tags",
		items: [
			...untagged,
			...tags
				.filter((g) => has(g.name))
				.map(
					(g): Suggestion => ({
						pick: { kind: "tag", name: g.name },
						label: g.name,
						hint: songCount(g.trackCount),
					}),
				),
		]
			.filter(fresh)
			.slice(0, LIMIT),
	});
	const onDeviceCount = onDevice?.size ?? 0;
	if (onDeviceCount > 0 && (q === "" || ON_DEVICE_WORDS.some((w) => w.includes(q)))) {
		groups.push({
			title: "Where it plays from",
			items: [
				{
					pick: { kind: "onDevice" } as Pick,
					label: "On this device",
					hint: songCount(onDeviceCount),
				},
			].filter(fresh),
		});
	}
	return groups.filter((g) => g.items.length > 0);
}
