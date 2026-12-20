import type { Playlist, Tag, Track } from "#/lib/api.ts";
import { foldText } from "#/lib/compare-text.ts";
import { splitNames } from "#/lib/names.ts";
import { type TagReach, trackHasTag } from "#/lib/tag-tree.ts";

export type PillKind = "artist" | "song" | "playlist" | "tag" | "untagged" | "onDevice";

/**
 * A picked filter shown in the search bar. `id` is the artist name, track id, playlist id or tag
 * name; `untagged` and `onDevice` have the one id of their constant pill.
 */
export interface Pill {
	kind: PillKind;
	label: string;
	id: string | number;
	/** A tag pill: whether it also finds the songs of the tags below it (the default). */
	reach?: TagReach;
}

export const pillKey = (p: Pill): string => `${p.kind}:${p.id}`;

/** Songs carrying no library tag at all. */
export const UNTAGGED_PILL: Pill = { kind: "untagged", label: "No tags", id: "none" };

/** Words that find the untagged pill when typed. */
const UNTAGGED_WORDS = ["no tags", "untagged", "without tags"];

/** Songs of the Remote Library that play from a file on this device (`on-device.ts`). */
export const ON_DEVICE_PILL: Pill = { kind: "onDevice", label: "On this device", id: "here" };

/** Words that find the on-device pill when typed. */
const ON_DEVICE_WORDS = ["on this device", "downloaded", "offline", "kept"];

/**
 * The songs on this device, while the library is a Remote Library kept on a remote place; null
 * otherwise, and then the on-device pill is never offered and finds nothing.
 */
export type OnDeviceIds = ReadonlySet<number> | null;

/**
 * Pills that answer the same question count as alternatives: "No tags" sits with the tags, so
 * "No tags" and "House" together show untagged songs and House songs. "On this device" is a
 * question of its own, so it narrows the others: with "House", the House songs kept here.
 */
type PillGroup = Exclude<PillKind, "untagged">;
const pillGroup = (kind: PillKind): PillGroup => (kind === "untagged" ? "tag" : kind);

const isUntagged = (t: Track): boolean => t.tags.length === 0;

export type PlaylistMembers = ReadonlyMap<number, ReadonlySet<number>>;

function matchesPill(t: Track, p: Pill, members: PlaylistMembers, onDevice: OnDeviceIds): boolean {
	switch (p.kind) {
		case "artist":
			return splitNames(t.artist).includes(String(p.id));
		case "song":
			return t.id === p.id;
		case "playlist":
			return members.get(Number(p.id))?.has(t.id) ?? false;
		case "tag":
			return trackHasTag(t, String(p.id), p.reach ?? "withSubtags");
		case "untagged":
			return isUntagged(t);
		case "onDevice":
			return onDevice?.has(t.id) ?? false;
	}
}

/**
 * Tracks matching the typed text and every kind of pill: pills of one kind are alternatives
 * (two artists show both), different kinds must all hold (an artist and a tag narrow down).
 */
export function filterTracks(
	tracks: readonly Track[],
	pills: readonly Pill[],
	text: string,
	members: PlaylistMembers,
	onDevice: OnDeviceIds,
): Track[] {
	const q = foldText(text.trim());
	const byKind = new Map<PillGroup, Pill[]>();
	for (const p of pills) {
		const group = pillGroup(p.kind);
		byKind.set(group, [...(byKind.get(group) ?? []), p]);
	}
	return tracks.filter((t) => {
		if (q !== "" && !foldText(`${t.title} ${t.artist} ${t.album}`).includes(q)) {
			return false;
		}
		return [...byKind.values()].every((group) =>
			group.some((p) => matchesPill(t, p, members, onDevice)),
		);
	});
}

export interface Suggestion {
	pill: Pill;
	/** Secondary text, e.g. the artist of a song or a track count. */
	hint: string;
}

export interface SuggestionGroup {
	title: string;
	items: Suggestion[];
}

const LIMIT = 5;

const songCount = (n: number): string => `${n} song${n === 1 ? "" : "s"}`;

/**
 * Palette entries for `query`, grouped. With nothing typed only playlists and tags are offered
 * (there are too many artists and songs to list). Already-picked pills are left out.
 */
export function suggest(
	query: string,
	tracks: readonly Track[],
	playlists: readonly Playlist[],
	tags: readonly Tag[],
	picked: readonly Pill[],
	onDevice: OnDeviceIds,
): SuggestionGroup[] {
	const q = foldText(query.trim());
	const taken = new Set(picked.map(pillKey));
	const has = (s: string) => q === "" || foldText(s).includes(q);
	const fresh = (s: Suggestion) => !taken.has(pillKey(s.pill));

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
				.map(([name, n]) => ({
					pill: { kind: "artist", label: name, id: name } as Pill,
					hint: songCount(n),
				}))
				.filter(fresh)
				.slice(0, LIMIT),
		});
		groups.push({
			title: "Songs",
			items: tracks
				.filter((t) => has(t.title))
				.map((t) => ({
					pill: { kind: "song", label: t.title, id: t.id } as Pill,
					hint: t.artist,
				}))
				.filter(fresh)
				.slice(0, LIMIT),
		});
	}
	groups.push({
		title: "Playlists",
		items: playlists
			.filter((p) => has(p.name))
			.map((p) => ({
				pill: { kind: "playlist", label: p.name, id: p.id } as Pill,
				hint: songCount(p.trackCount),
			}))
			.filter(fresh)
			.slice(0, LIMIT),
	});
	const untaggedCount = tracks.filter(isUntagged).length;
	const untagged: Suggestion[] =
		untaggedCount > 0 && (q === "" || UNTAGGED_WORDS.some((w) => w.includes(q)))
			? [{ pill: UNTAGGED_PILL, hint: songCount(untaggedCount) }]
			: [];
	groups.push({
		title: "Tags",
		items: [
			...untagged,
			...tags
				.filter((g) => has(g.name))
				.map((g) => ({
					pill: { kind: "tag", label: g.name, id: g.name } as Pill,
					hint: songCount(g.trackCount),
				})),
		]
			.filter(fresh)
			.slice(0, LIMIT),
	});
	const onDeviceCount = onDevice?.size ?? 0;
	if (onDeviceCount > 0 && (q === "" || ON_DEVICE_WORDS.some((w) => w.includes(q)))) {
		groups.push({
			title: "Where it plays from",
			items: [{ pill: ON_DEVICE_PILL, hint: songCount(onDeviceCount) }].filter(fresh),
		});
	}
	return groups.filter((g) => g.items.length > 0);
}
