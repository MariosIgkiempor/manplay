import { describe, expect, it } from "vitest";
import type { DetailOrigin, DetailView } from "#/context/detail-context.ts";
import { type ShownDetail, withShown } from "#/lib/detail-cards.ts";

const tile = (name: string): DetailOrigin => ({
	element: { name } as unknown as Element,
	box: null,
});
const album: DetailView = { kind: "album", key: "a" };
const song: DetailView = { kind: "song", trackId: 1 };
const first: ShownDetail = { view: album, origin: tile("a"), opened: 1 };

describe("withShown", () => {
	const cards = withShown([], first);

	it("opens a card as wide as its view asks for", () => {
		expect(cards).toEqual([{ ...first, id: 1, width: 672 }]);
	});

	it("changes nothing for what already shows", () => {
		expect(withShown(cards, first)).toBe(cards);
	});

	it("shows another view in the same card, at the width it opened with", () => {
		expect(withShown(cards, { ...first, view: song })).toEqual([
			{ ...first, view: song, id: 1, width: 672 },
		]);
	});

	it("opens the card again that is shrinking back into the same thing", () => {
		expect(withShown(cards, { ...first, opened: 2 })).toEqual([
			{ ...first, opened: 2, id: 1, width: 672 },
		]);
	});

	it.each([
		{ name: "another thing", next: { ...first, origin: tile("b"), opened: 2 } },
		{ name: "another view from the same thing", next: { ...first, view: song, opened: 2 } },
		{
			name: "nothing on the page",
			next: { ...first, origin: { element: null, box: null }, opened: 2 },
		},
	])("keeps a card on its way out beside a new one, opened from $name", ({ next }) => {
		const both = withShown(cards, next);
		expect(both.map((card) => [card.id, card.opened])).toEqual([
			[1, 1],
			[2, 2],
		]);
	});
});
