import { describe, expect, it } from "vitest";
import { folded } from "#/lib/fold.ts";

describe("folded", () => {
	it("shows everything when the list is short", () => {
		expect(folded(3, { first: 5 }, 0)).toEqual({ shown: 3, hidden: 0, next: 0 });
	});

	it("never folds a single item away", () => {
		expect(folded(6, { first: 5 }, 0)).toEqual({ shown: 6, hidden: 0, next: 0 });
		expect(folded(7, { first: 5 }, 0)).toEqual({ shown: 5, hidden: 2, next: 2 });
		expect(folded(601, { first: 300, page: 300 }, 1)).toEqual({ shown: 601, hidden: 0, next: 0 });
	});

	it("shows the rest at once without a page", () => {
		expect(folded(28, { first: 4 }, 0)).toEqual({ shown: 4, hidden: 24, next: 24 });
		expect(folded(28, { first: 4 }, 1)).toEqual({ shown: 28, hidden: 0, next: 0 });
	});

	it("shows a page at a time, the last one short", () => {
		expect(folded(750, { first: 300, page: 300 }, 0)).toEqual({
			shown: 300,
			hidden: 450,
			next: 300,
		});
		expect(folded(750, { first: 300, page: 300 }, 1)).toEqual({
			shown: 600,
			hidden: 150,
			next: 150,
		});
		expect(folded(750, { first: 300, page: 300 }, 2)).toEqual({ shown: 750, hidden: 0, next: 0 });
	});
});
