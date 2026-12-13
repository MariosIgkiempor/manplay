import { afterEach, describe, expect, it } from "vitest";
import {
	beginStroke,
	endStroke,
	extendStroke,
	getBrush,
	startPainting,
	stopPainting,
	strokeChanges,
} from "#/lib/paint-mode.ts";

afterEach(stopPainting);

describe("strokes", () => {
	it("need a brush", () => {
		expect(beginStroke(1, [])).toBe(false);
		expect(endStroke()).toBeNull();
	});

	it("add the tag when the first song lacks it", () => {
		startPainting("Energy/Peak");
		beginStroke(1, ["Genre/House"]);
		extendStroke(2);
		expect(endStroke()).toEqual({ adds: true, ids: [1, 2] });
	});

	it("take the tag off when the first song has it", () => {
		startPainting("Energy/Peak");
		beginStroke(1, ["energy/peak"]);
		expect(endStroke()?.adds).toBe(false);
	});

	it("take each song once, and nothing after they end", () => {
		startPainting("Peak");
		beginStroke(1, []);
		expect(extendStroke(1)).toBe(false);
		expect(extendStroke(2)).toBe(true);
		endStroke();
		expect(extendStroke(3)).toBe(false);
	});

	it("are dropped when painting stops", () => {
		startPainting("Peak");
		beginStroke(1, []);
		stopPainting();
		expect(getBrush()).toBeNull();
		expect(endStroke()).toBeNull();
	});
});

describe("strokeChanges", () => {
	const tags = new Map<number, string[]>([
		[1, []],
		[2, ["Peak"]],
		[3, ["Peak/Big"]],
	]);
	const tagsOf = (id: number) => tags.get(id);

	it("adds only to songs without the tag itself", () => {
		expect(strokeChanges({ adds: true, ids: [1, 2, 3, 9] }, "Peak", tagsOf)).toEqual([1, 3]);
	});

	it("takes off only from songs with it", () => {
		expect(strokeChanges({ adds: false, ids: [1, 2, 3] }, "Peak", tagsOf)).toEqual([2]);
	});
});
