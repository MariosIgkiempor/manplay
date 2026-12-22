import type { Tag } from "#/lib/api.ts";
import { foldText } from "#/lib/compare-text.ts";
import type { OptionKey } from "#/lib/option-cursor.ts";
import { buildTagTree, flattenTagTree, type TagNode } from "#/lib/tag-tree.ts";

/**
 * What every tag picker offers: the library's tags as the tree the sidebar shows, always unfolded,
 * and a name of its own where a new tag may be made.
 */

/** One level of the tree. */
export interface TagLevel {
	kind: "level";
	key: OptionKey;
	node: TagNode;
	depth: number;
	/** False for a level that is only there for what is under it. */
	pickable: boolean;
}

/** A tag that would be made by picking it. */
export interface NewTag {
	kind: "new";
	key: OptionKey;
	name: string;
	pickable: true;
}

export type TagOption = TagLevel | NewTag;

/** The key of the tag called `name`, whatever its case. */
export const tagOptionKey = (name: string): OptionKey => `tag:${name.toLowerCase()}`;

/**
 * The tree of the tags `query` finds among those `offers` lets through: a tag is found by any part
 * of its path. The levels above a found tag are kept, not pickable, so it still reads as a tree.
 */
export function tagRows(
	tags: readonly Tag[],
	query: string,
	offers: (node: TagNode) => boolean,
): TagLevel[] {
	const needle = foldText(query.trim());
	const rows: TagLevel[] = [];
	const walk = (nodes: readonly TagNode[], depth: number) => {
		for (const node of nodes) {
			const at = rows.length;
			const pickable = offers(node) && foldText(node.name).includes(needle);
			rows.push({ kind: "level", key: tagOptionKey(node.name), node, depth, pickable });
			walk(node.children, depth + 1);
			if (!pickable && rows.length === at + 1) {
				rows.pop();
			}
		}
	};
	walk(buildTagTree(tags), 0);
	return rows;
}

/** The option to make a tag called `query`: none while nothing is typed, or when there is one. */
export function newTagOption(tags: readonly Tag[], query: string): NewTag[] {
	const name = query.trim();
	const key = tagOptionKey(name);
	const known = flattenTagTree(tags).some(({ node }) => tagOptionKey(node.name) === key);
	return name === "" || known ? [] : [{ kind: "new", key, name, pickable: true }];
}

/** How a tag can answer a query, closest first. */
const CLOSENESS: readonly ((path: string, leaf: string, needle: string) => boolean)[] = [
	(path, _leaf, needle) => path === needle,
	(_path, leaf, needle) => leaf === needle,
	(_path, leaf, needle) => leaf.startsWith(needle),
	(_path, leaf, needle) => leaf.includes(needle),
	() => true,
];

/**
 * Where in `options` the tag is that `query` most likely means, which Enter picks at first: the
 * first in the tree of the closest ones, a new tag only when no other can be picked. -1 without any.
 */
export function bestMatch(options: readonly TagOption[], query: string): number {
	const needle = foldText(query.trim());
	for (const isClose of CLOSENESS) {
		const at = options.findIndex(
			(option) =>
				option.kind === "level" &&
				option.pickable &&
				isClose(foldText(option.node.name), foldText(option.node.label), needle),
		);
		if (at >= 0) {
			return at;
		}
	}
	return options.findIndex((option) => option.kind === "new");
}
