import { useEffect, useState } from "react";
import { type DeckSnapshot, onPerformState, type PerformState } from "#/lib/api.ts";

/** One of performance mode's decks, as far as the tutorial needs to know. */
export interface DeckFacts {
	loaded: boolean;
	playing: boolean;
	synced: boolean;
}

/** How performance mode's decks and crossfader stand. */
export interface MixFacts {
	one: DeckFacts;
	two: DeckFacts;
	/** The crossfader is on deck two, near enough: only that deck is heard. */
	acrossToTwo: boolean;
}

/** From here to its end, the crossfader counts as all the way across. */
const ACROSS = 0.95;

const EMPTY_DECK: DeckFacts = { loaded: false, playing: false, synced: false };

export const NO_MIX: MixFacts = { one: EMPTY_DECK, two: EMPTY_DECK, acrossToTwo: false };

const deckFacts = ({ loaded, playing, sync }: DeckSnapshot): DeckFacts => ({
	loaded,
	playing,
	synced: sync,
});

export const mixFacts = ({ decks: [one, two], crossfader }: PerformState): MixFacts => ({
	one: deckFacts(one),
	two: deckFacts(two),
	acrossToTwo: crossfader >= ACROSS,
});

const sameDeck = (a: DeckFacts, b: DeckFacts) =>
	a.loaded === b.loaded && a.playing === b.playing && a.synced === b.synced;

export const sameMix = (a: MixFacts, b: MixFacts) =>
	a.acrossToTwo === b.acrossToTwo && sameDeck(a.one, b.one) && sameDeck(a.two, b.two);

/** The decks from the engine's reports, about thirty a second; drawn again only when one of the facts changes. */
export function useMixFacts(): MixFacts {
	const [mix, setMix] = useState(NO_MIX);
	useEffect(() => {
		const listening = onPerformState((state) => {
			const next = mixFacts(state);
			setMix((was) => (sameMix(was, next) ? was : next));
		});
		return () => void listening.then((unlisten) => unlisten());
	}, []);
	return mix;
}
