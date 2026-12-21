import { dayLabel } from "#/lib/format.ts";
import type { HistorySource, Stat } from "#/lib/history.ts";
import type { Op } from "#/lib/ops.ts";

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

/**
 * The op a run's count is. A count carries only its words ("uploaded", "up to date"), so the op
 * is read from them. What is neither lost nor left alone came into the library on an import, and
 * went out on anything else.
 */
export function statOp(stat: Stat, source: HistorySource): Op {
	if (stat.bad) {
		return "fail";
	}
	if (/removed|deleted/.test(stat.label)) {
		return "remove";
	}
	if (/up to date|skipped|already/.test(stat.label)) {
		return "skip";
	}
	return source === "import" ? "download" : "upload";
}
