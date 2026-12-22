import { describe, expect, it } from "vitest";
import { movedAfter, placeAfter } from "#/lib/list-reorder.ts";

const LIST = ["a", "b", "c", "d", "e"];

describe("where a drop beside an item puts what is moved", () => {
	it.each([
		["after an item: right after it", ["a"], "c", "after", "c"],
		["before an item: after the one before it", ["a"], "d", "before", "c"],
		["before the first item: the start", ["c"], "a", "before", null],
		["before the item after a moved one: skips the moved one", ["b"], "c", "before", "a"],
		["after a moved item: after the one before it", ["c", "d"], "d", "after", "b"],
		["every item before it is moved: the start", ["a", "b"], "c", "before", null],
	] as const)("%s", (_, moved, target, side, after) => {
		expect(placeAfter(LIST, new Set<string>(moved), target, side)).toBe(after);
	});
});

describe("the list once items are moved", () => {
	it.each([
		["one down", ["a"], "c", ["b", "c", "a", "d", "e"]],
		["one up", ["d"], "a", ["a", "d", "b", "c", "e"]],
		["to the start", ["c"], null, ["c", "a", "b", "d", "e"]],
		["to the end", ["a"], "e", ["b", "c", "d", "e", "a"]],
		["several, in the order given", ["d", "a"], "b", ["b", "d", "a", "c", "e"]],
		["one not in the list is left out", ["z", "a"], "e", ["b", "c", "d", "e", "a"]],
		["dropped where it is: nothing changes", ["b"], "a", LIST],
	] as const)("%s", (_, moved, after, result) => {
		expect(movedAfter(LIST, moved, after)).toEqual(result);
	});
});
