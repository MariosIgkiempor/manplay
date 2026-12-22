import {
	type NameTemplate,
	type Naming,
	type SmartListing,
	type Tag,
	type Track,
	templateIdSchema,
} from "#/lib/api.ts";
import { GENERATED, nameParts, nameText } from "#/lib/smart-name.ts";
import { tagWithin, trackHasTag } from "#/lib/tag-tree.ts";
import { buildTracks, fakeSmart } from "./fake-library.ts";
import { createSmartFolder, type FakeSmartFolders } from "./fake-smart-tree.ts";

/**
 * What the tutorial's Tidy the sidebar chapter starts with that nobody made in a step: a library
 * sorted by genre, as its person would have it by then, with a smart playlist and a name template
 * to name it from. The tags are the ones the made-up songs have in every other scenario; House has
 * one below it, so that a "Group by" folder shows a tag with subtags too.
 */

/** The parts of the made-up library that being sorted changes. */
export interface SortedLibrary {
	tracks: Track[];
	tags: Tag[];
	smart: SmartListing[];
	smartFolders: FakeSmartFolders;
	nameTemplates: NameTemplate[];
	given: Given;
}

/** The tags and the smart playlist brought along, by id: History tells only what the person did. */
export interface Given {
	tags: ReadonlySet<number>;
	smart: number | null;
}

export const NOTHING_GIVEN: Given = { tags: new Set(), smart: null };

const GENRE = "Genre";
const HOUSE = `${GENRE}/House`;
const DEEP = `${HOUSE}/Deep`;
const TECHNO = `${GENRE}/Techno`;
const ENERGY = "Energy";
const PEAK = `${ENERGY}/Peak`;
const VOCAL = "Vocal";

/** The tags the songs carry, each after the ones above it. */
const ON_SONGS = [HOUSE, DEEP, TECHNO, PEAK, VOCAL] as const;

const TEMPLATE: NameTemplate = {
	id: templateIdSchema.parse("energy-first"),
	name: "Energy first",
	pieces: [{ tag: ENERGY }, { text: " " }, { tag: GENRE }],
};

const nextId = (items: readonly { id: number }[]) => Math.max(0, ...items.map(({ id }) => id)) + 1;

const sameTag = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/** `library` as the Tidy the sidebar chapter finds it: what is already in it stays, the rest is added. */
export function sorted(library: SortedLibrary): SortedLibrary {
	if (library.given !== NOTHING_GIVEN) {
		return library;
	}
	const tagsInFull = new Map(buildTracks(1).map((track) => [track.id, track]));
	const tracks = library.tracks.map((track) => {
		const wanted = new Set(
			tagsInFull
				.get(track.id)
				?.tags.map((tag) => ON_SONGS.findLast((name) => tagWithin(tag, name))),
		);
		const added = ON_SONGS.filter((name) => wanted.has(name) && !trackHasTag(track, name));
		return added.length === 0 ? track : { ...track, tags: [...track.tags, ...added] };
	});
	const firstTag = nextId(library.tags);
	const brought = [GENRE, ENERGY, ...ON_SONGS].filter(
		(name) => !library.tags.some((tag) => sameTag(tag.name, name)),
	);
	const tags = brought.map(
		(name, index): Tag => ({
			id: firstTag + index,
			name,
			trackCount: tracks.filter((track) => trackHasTag(track, name)).length,
			scope: "shared",
			hidden: false,
			held: false,
			exportName: null,
			icon: null,
			oneOf: false,
		}),
	);
	const playlist = fakeSmart({
		id: nextId(library.smart),
		name: "",
		rules: {
			match: "all",
			rows: [{ kind: "tags", match: "all", tags: [HOUSE, PEAK], tagOnly: [] }],
		},
		scope: "shared",
		naming: GENERATED,
	});
	return {
		...library,
		tracks,
		tags: [...library.tags, ...tags],
		smart: [...library.smart, playlist],
		nameTemplates: [...library.nameTemplates, TEMPLATE],
		given: {
			tags: new Set(tags.map(({ id }) => id)),
			smart: playlist.id,
		},
	};
}

/** `library` as the chapter leaves it: House with an icon, a folder by genre, a name from the template. */
export function tidied(library: SortedLibrary): SortedLibrary {
	const start = sorted(library);
	const naming: Naming = { kind: "template", template: TEMPLATE.id, icons: false };
	const smartFolders = structuredClone(start.smartFolders);
	createSmartFolder({ ...start, smartFolders }, "By Genre", null, { kind: "grouped", by: [GENRE] });
	return {
		...start,
		smartFolders,
		tags: start.tags.map((tag) =>
			tag.name === HOUSE ? { ...tag, icon: { kind: "emoji", emoji: "🔥" } } : tag,
		),
		smart: start.smart.map((smart) => {
			const parts =
				smart.id === start.given.smart ? nameParts(smart.rules, naming, [TEMPLATE]) : null;
			return parts === null ? smart : { ...smart, naming, name: nameText(parts), nameParts: parts };
		}),
	};
}
