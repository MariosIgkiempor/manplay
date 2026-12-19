import { describe, expect, it } from "vitest";
import {
	moved,
	type Placed,
	removedAt,
	shuffled,
	unshuffled,
	withAdded,
	withNext,
	withoutUpcoming,
} from "#/lib/queue.ts";

const q = (...numbers: number[]) => numbers.map((id) => ({ id }));
const ids = (list: readonly { id: number }[]) => list.map((t) => t.id);

describe("withNext", () => {
	it.each<[string, number[], number, number[], number[]]>([
		["after the playing song", [1, 2, 3], 0, [9], [1, 9, 2, 3]],
		["several, in their order", [1, 2, 3], 1, [8, 9], [1, 2, 8, 9, 3]],
		["moving one already waiting", [1, 2, 3, 4], 0, [4], [1, 4, 2, 3]],
		["not the playing song again", [1, 2, 3], 0, [1, 9], [1, 9, 2, 3]],
		["at the end of the queue", [1, 2], 1, [9], [1, 2, 9]],
	])("puts songs %s", (_, queue, index, songs, expected) => {
		expect(ids(withNext(q(...queue), index, q(...songs)))).toEqual(expected);
	});
});

describe("withAdded", () => {
	it.each<[string, number[], number, number[], number[]]>([
		["at the end", [1, 2, 3], 0, [9], [1, 2, 3, 9]],
		["moving one already waiting to the end", [1, 2, 3], 0, [2], [1, 3, 2]],
		["not the songs already played", [1, 2, 3], 1, [1], [1, 2, 3]],
	])("adds songs %s", (_, queue, index, songs, expected) => {
		expect(ids(withAdded(q(...queue), index, q(...songs)))).toEqual(expected);
	});
});

/** The queue's ids, with the playing one in brackets: `1 [2] 3`. */
const shown = ({ queue, index }: Placed<{ id: number }>) =>
	queue.map((t, at) => (at === index ? `[${t.id}]` : String(t.id))).join(" ");

/** Numbers in turn, as `Math.random` would give them. */
const randoms = (...numbers: number[]) => {
	let at = 0;
	return () => numbers[at++ % numbers.length] ?? 0;
};

describe("shuffled", () => {
	it("plays the playing song first and the rest in the order the dice say", () => {
		// Fisher-Yates over [1, 3, 4, 5] from the end: 0.99 keeps 5, 0 swaps 4 with 1, 0.5 keeps 3.
		expect(shown(shuffled(q(1, 2, 3, 4, 5), 1, randoms(0.99, 0, 0.5)))).toBe("[2] 4 3 1 5");
	});

	it("keeps every song exactly once", () => {
		const { queue } = shuffled(q(1, 2, 3, 4, 5, 6), 3, Math.random);
		expect(ids(queue).sort()).toEqual([1, 2, 3, 4, 5, 6]);
		expect(queue[0]?.id).toBe(4);
	});

	it("leaves a queue with nothing playing alone", () => {
		expect(shown(shuffled(q(1, 2), 5, Math.random))).toBe("1 2");
	});
});

describe("unshuffled", () => {
	it.each<[string, number[], number, number[], string]>([
		["back in the order they came in", [3, 1, 4, 2, 5], 0, [1, 2, 3, 4, 5], "1 2 [3] 4 5"],
		[
			"with added songs right after the playing one",
			[2, 9, 4, 1, 3],
			0,
			[1, 2, 3, 4],
			"1 [2] 9 3 4",
		],
		["leaving out songs taken out meanwhile", [4, 1], 1, [1, 2, 3, 4], "[1] 4"],
		["with a playing song added since first", [9, 3, 8, 1], 0, [1, 2, 3], "[9] 8 1 3"],
	])("puts the songs %s", (_, queue, index, source, expected) => {
		expect(shown(unshuffled(q(...queue), index, q(...source)))).toBe(expected);
	});

	it("undoes a shuffle", () => {
		const source = q(1, 2, 3, 4, 5, 6, 7);
		const mixed = shuffled(source, 4, Math.random);
		expect(shown(unshuffled(mixed.queue, mixed.index, source))).toBe("1 2 3 4 [5] 6 7");
	});
});

describe("queue edits keep the playing song playing", () => {
	it.each<[string, Placed<{ id: number }>, string]>([
		["removing a song waiting", removedAt(q(1, 2, 3, 4), 1, 2), "1 [2] 4"],
		["removing a song played", removedAt(q(1, 2, 3, 4), 2, 0), "2 [3] 4"],
		["refusing to remove the playing song", removedAt(q(1, 2, 3), 1, 1), "1 [2] 3"],
		["moving a waiting song up", moved(q(1, 2, 3, 4), 0, 3, 1), "[1] 4 2 3"],
		["moving a waiting song down", moved(q(1, 2, 3, 4), 0, 1, 3), "[1] 3 4 2"],
		["moving a played song past it", moved(q(1, 2, 3, 4), 1, 0, 2), "[2] 3 1 4"],
		["moving a waiting song before it", moved(q(1, 2, 3, 4), 1, 3, 0), "4 1 [2] 3"],
		["moving the playing song itself", moved(q(1, 2, 3), 0, 0, 2), "2 3 [1]"],
		["refusing a move off the end", moved(q(1, 2, 3), 0, 1, 3), "[1] 2 3"],
		["clearing what waits", withoutUpcoming(q(1, 2, 3, 4), 1), "1 [2]"],
	])("%s", (_, result, expected) => {
		expect(shown(result)).toBe(expected);
	});
});
