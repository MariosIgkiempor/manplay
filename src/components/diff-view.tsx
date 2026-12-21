import { compareText } from "#/lib/compare-text.ts";

/** The look of one kind of change in a diff: add, change, move or remove. */
export type Tone = "add" | "change" | "move" | "remove";

export const TONE: Record<Tone, { sign: string; row: string; text: string }> = {
	add: { sign: "+", row: "bg-success/10", text: "text-success" },
	change: { sign: "~", row: "bg-warning/10", text: "text-warning" },
	move: { sign: "→", row: "bg-move/10", text: "text-move" },
	remove: { sign: "−", row: "bg-destructive/10", text: "text-destructive" },
};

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
	const cmp = compareText;
	return [...groups]
		.sort(([x], [y]) => cmp(x, y))
		.map(([dir, list]) => [dir, list.toSorted((x, y) => cmp(nameOf(x), nameOf(y)))]);
}
