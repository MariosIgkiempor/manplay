import { describe, expect, it } from "vitest";
import { groupByDay } from "#/lib/timeline.ts";

describe("groupByDay", () => {
	it("puts each thing under the local day it happened on", () => {
		const now = new Date(2026, 11, 6, 15, 0).getTime();
		const today = new Date(2026, 11, 6, 9).getTime() / 1000;
		const yesterday = new Date(2026, 11, 5, 9).getTime() / 1000;
		const days = groupByDay([today, yesterday + 100, yesterday], (at) => at, now);
		expect(days.map((d) => [d.label, d.items.length])).toEqual([
			["Today", 1],
			["Yesterday", 2],
		]);
	});
});
