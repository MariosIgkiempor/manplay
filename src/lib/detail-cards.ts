import type { DetailOrigin, DetailView } from "#/context/detail-context.ts";
import { detailCardWidth, detailViewKey } from "#/lib/detail-views.ts";

/** What the details show now. */
export interface ShownDetail {
	view: DetailView;
	origin: DetailOrigin;
	/** Counts each time something is opened; going on inside the same card keeps it. */
	opened: number;
}

/** A card on the page: the one that shows the details, or one still shrinking back. */
export interface OpenedCard extends ShownDetail {
	/** Tells it from the other cards for as long as it is on the page. */
	id: number;
	/** In pixels: what it opened at, which it keeps as its view changes. */
	width: number;
}

/**
 * The cards with `shown` in one of them: the card already showing it, one shrinking back into the
 * thing it was just opened from again, or a new one. The rest go on shrinking.
 */
export function withShown(cards: readonly OpenedCard[], shown: ShownDetail): readonly OpenedCard[] {
	const current = cards.find((card) => card.opened === shown.opened);
	if (current) {
		return current.view === shown.view
			? cards
			: cards.map((card) => (card === current ? { ...card, view: shown.view } : card));
	}
	const returning = cards.find(
		(card) =>
			card.origin.element !== null &&
			card.origin.element === shown.origin.element &&
			detailViewKey(card.view) === detailViewKey(shown.view),
	);
	if (returning) {
		return cards.map((card) => (card === returning ? { ...card, ...shown } : card));
	}
	return [...cards, { ...shown, id: shown.opened, width: detailCardWidth(shown.view) }];
}
