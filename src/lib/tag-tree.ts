import type { Scope, Tag, Track } from "#/lib/api.ts";
import { compareText } from "#/lib/compare-text.ts";

/** Library tags are paths: `Genre/Electronic/House` sits under `Genre/Electronic` and `Genre`. */
export const TAG_SEP = "/";

/** True when `tag` is `ancestor` itself or anywhere below it (case-insensitive). */
export function tagWithin(tag: string, ancestor: string): boolean {
	const t = tag.toLowerCase();
	const a = ancestor.toLowerCase();
	return t === a || t.startsWith(`${a}${TAG_SEP}`);
}

/** Whether a tag stands for its own songs only, or for the songs of the tags below it too. */
export type TagReach = "withSubtags" | "tagOnly";

/** True when `tag` is `wanted`, or with `withSubtags` anywhere below it (case-insensitive). */
export function tagMatches(tag: string, wanted: string, reach: TagReach): boolean {
	return reach === "withSubtags"
		? tagWithin(tag, wanted)
		: tag.toLowerCase() === wanted.toLowerCase();
}

/** True when the track carries `name`, or with `withSubtags` (the default) any tag below it. */
export function trackHasTag(track: Track, name: string, reach: TagReach = "withSubtags"): boolean {
	return track.tags.some((t) => tagMatches(t, name, reach));
}

/** Whether any tag in `tags` sits below `name`. */
export function hasSubtags(tags: readonly { name: string }[], name: string): boolean {
	const prefix = `${name.toLowerCase()}${TAG_SEP}`;
	return tags.some((t) => t.name.toLowerCase().startsWith(prefix));
}

/** Every tag's path and the paths above it: `Genre` of `Genre/House`, itself a tag or not. */
export function tagPaths(tags: readonly { name: string }[]): string[] {
	const paths = new Set<string>();
	for (const { name } of tags) {
		const levels = name.split(TAG_SEP);
		for (let depth = 1; depth <= levels.length; depth += 1) {
			paths.add(levels.slice(0, depth).join(TAG_SEP));
		}
	}
	return [...paths].sort((a, b) => a.localeCompare(b));
}

/** The last level of a tag path: `Genre/House` → `House`. */
export function tagLeaf(name: string): string {
	return name.slice(name.lastIndexOf(TAG_SEP) + 1);
}

export interface TagNode {
	/** Full path. */
	name: string;
	/** Last level only. */
	label: string;
	/** Songs tagged here or below. */
	trackCount: number;
	/** The tag's row; `null` for a parent level that exists only because a child does. */
	id: number | null;
	scope: Scope;
	/** Shown under a held name (see Clashes). */
	held: boolean;
	children: TagNode[];
}

/** Nests a flat tag list by path. A parent missing from the list still gets a node. */
export function buildTagTree(tags: readonly Tag[]): TagNode[] {
	const byKey = new Map<string, TagNode>();
	const roots: TagNode[] = [];
	const nodeFor = (path: string): TagNode => {
		const key = path.toLowerCase();
		let node = byKey.get(key);
		if (!node) {
			node = {
				name: path,
				label: tagLeaf(path),
				trackCount: 0,
				id: null,
				scope: "shared",
				held: false,
				children: [],
			};
			byKey.set(key, node);
			const cut = path.lastIndexOf(TAG_SEP);
			(cut < 0 ? roots : nodeFor(path.slice(0, cut)).children).push(node);
		}
		return node;
	};
	for (const t of tags) {
		const node = nodeFor(t.name);
		node.name = t.name;
		node.label = tagLeaf(t.name);
		node.trackCount = t.trackCount;
		node.id = t.id;
		node.scope = t.scope ?? "shared";
		node.held = t.held ?? false;
	}
	const sort = (nodes: TagNode[]) => {
		nodes.sort((a, b) => compareText(a.label, b.label));
		for (const n of nodes) {
			sort(n.children);
		}
	};
	sort(roots);
	return roots;
}

/** The tree in display order (parents before their children), every level expanded. */
export function flattenTagTree(
	tags: readonly Tag[],
	/** Puts the subtags of `parent` (its full name lowercased, `""` at the top) in their order. */
	orderLevel: (nodes: readonly TagNode[], parent: string) => readonly TagNode[] = (nodes) => nodes,
): { node: TagNode; depth: number }[] {
	const out: { node: TagNode; depth: number }[] = [];
	const walk = (nodes: readonly TagNode[], parent: string, depth: number) => {
		for (const node of orderLevel(nodes, parent)) {
			out.push({ node, depth });
			walk(node.children, node.name.toLowerCase(), depth + 1);
		}
	};
	walk(buildTagTree(tags), "", 0);
	return out;
}

/** A tag's own name as typed, or null for one that cannot be used. */
export const parseTagLeaf = (v: string) => {
	const t = v.trim();
	return t === "" || t.includes(TAG_SEP) ? null : t;
};
