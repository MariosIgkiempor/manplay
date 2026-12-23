import { describe, expect, it } from "vitest";
import { createPace } from "./refresh-pace.ts";

/** The times, of news every `stepMs` over `forMs`, at which it was due. */
function dueTimes(stepMs: number, forMs: number): number[] {
	const pace = createPace(5000);
	const times: number[] = [];
	for (let now = 0; now <= forMs; now += stepMs) {
		if (pace.isDue(now)) {
			times.push(now);
		}
	}
	return times;
}

describe("createPace", () => {
	it.each([
		["news far faster than it", 100, 20_000, [5000, 10_000, 15_000, 20_000]],
		["news a little slower than it", 6000, 18_000, [6000, 12_000, 18_000]],
		["a run over before the first time", 100, 4900, []],
	])("goes by the clock with %s", (_, stepMs, forMs, expected) => {
		expect(dueTimes(stepMs, forMs)).toEqual(expected);
	});

	it("waits the whole time again in a new run", () => {
		const pace = createPace(5000);
		pace.isDue(0);
		pace.restart();
		expect(pace.isDue(60_000)).toBe(false);
		expect(pace.isDue(65_000)).toBe(true);
	});
});
