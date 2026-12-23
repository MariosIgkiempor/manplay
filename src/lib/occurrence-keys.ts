/** Names one place of a song in a list that can hold it more than once. */
export type OccurrenceKey = `${number}#${number}`;

/**
 * A key for each id of a list in order: the id and which time it comes, so a row keeps its key as
 * rows before it are added, moved or removed.
 */
export function occurrenceKeys(ids: readonly number[]): OccurrenceKey[] {
	const seen = new Map<number, number>();
	return ids.map((id) => {
		const times = seen.get(id) ?? 0;
		seen.set(id, times + 1);
		return `${id}#${times}` as const;
	});
}
