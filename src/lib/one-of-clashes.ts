import { TAG_SEP } from "#/lib/tag-tree.ts";

/**
 * Songs that break a one-of tag (`Tag.oneOf`): they hold subtags of it on more than one branch,
 * say `Energy/Low` and `Energy/Mid`. Tagging keeps a song to one branch (`db::tag_tracks`), but a
 * song can get there anyway: tagged before the tag became one-of, or on a build that does not
 * know one-of yet. Subtags on one branch (`Energy/Low` and `Energy/Low/Soft`) do not clash.
 */

/** One branch a clashing song holds: its first level under the one-of tag, and a tag it has there. */
export interface ClashBranch {
	/** The branch's name under the one-of tag, e.g. "Low". */
	label: string;
	/** A tag the song holds on the branch; tagging the song with it again takes the other branches off. */
	keep: string;
}

export interface OneOfClash {
	trackId: number;
	/** The one-of tag, e.g. "Energy". */
	group: string;
	/** Two or more, in the order the song holds them. */
	branches: ClashBranch[];
}

/** Every clash, one per song and one-of tag, in the order of `tracks`, then of the tags. */
export function oneOfClashes(
	tracks: readonly { id: number; tags: readonly string[] }[],
	tags: readonly { name: string; oneOf: boolean }[],
): OneOfClash[] {
	const groups = tags.filter((t) => t.oneOf).map((t) => t.name);
	if (groups.length === 0) {
		return [];
	}
	return tracks.flatMap((track) =>
		groups.flatMap((group) => {
			const branches = branchesUnder(track.tags, group);
			return branches.length > 1 ? [{ trackId: track.id, group, branches }] : [];
		}),
	);
}

/** The branches of `group` a song's tags fall on, each once. */
function branchesUnder(tags: readonly string[], group: string): ClashBranch[] {
	const prefix = `${group}${TAG_SEP}`.toLowerCase();
	const byBranch = new Map<string, ClashBranch>();
	for (const tag of tags) {
		if (!tag.toLowerCase().startsWith(prefix)) {
			continue;
		}
		const label = tag.slice(prefix.length).split(TAG_SEP)[0] ?? "";
		const key = label.toLowerCase();
		if (label !== "" && !byBranch.has(key)) {
			byBranch.set(key, { label, keep: tag });
		}
	}
	return [...byBranch.values()];
}

/** How many songs have at least one clash. */
export function clashingSongs(clashes: readonly OneOfClash[]): number {
	return new Set(clashes.map((c) => c.trackId)).size;
}
