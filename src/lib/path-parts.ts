import { compareText } from "#/lib/compare-text.ts";

/**
 * A file's path in the three parts a list draws apart: its folders (up to and with the last `/`
 * or `\`), its name, and its extension (with its dot). A name that starts with its only dot, such
 * as `.DS_Store`, has no extension.
 */
export function pathParts(path: string): { folders: string; name: string; ext: string } {
	const cut = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\")) + 1;
	const dot = path.lastIndexOf(".");
	const hasExt = dot > cut;
	return {
		folders: path.slice(0, cut),
		name: path.slice(cut, hasExt ? dot : undefined),
		ext: hasExt ? path.slice(dot) : "",
	};
}

/** Groups items by folder, sorted by folder and then by name, like the hunks of a diff. */
export function groupByDir<T>(
	items: readonly T[],
	dirOf: (item: T) => string,
	nameOf: (item: T) => string,
): [string, T[]][] {
	const groups = new Map<string, T[]>();
	for (const item of items) {
		const dir = dirOf(item);
		groups.set(dir, [...(groups.get(dir) ?? []), item]);
	}
	return [...groups]
		.sort(([x], [y]) => compareText(x, y))
		.map(([dir, list]) => [dir, list.toSorted((x, y) => compareText(nameOf(x), nameOf(y)))]);
}
