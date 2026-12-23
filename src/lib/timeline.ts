import { dayLabel } from "#/lib/format.ts";

/** A day's things, under the day's name. */
export interface Day<T> {
	key: string;
	label: string;
	items: T[];
}

/** Things (newest first) under the local day each happened on; `at` says when, in Unix seconds. */
export function groupByDay<T>(
	items: readonly T[],
	at: (item: T) => number,
	nowMs: number = Date.now(),
): Day<T>[] {
	const days: Day<T>[] = [];
	for (const item of items) {
		const key = new Date(at(item) * 1000).toDateString();
		const last = days.at(-1);
		if (last?.key === key) {
			last.items.push(item);
		} else {
			days.push({ key, label: dayLabel(at(item), nowMs), items: [item] });
		}
	}
	return days;
}
