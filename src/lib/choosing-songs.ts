import { type RefObject, useEffect, useMemo, useRef, useSyncExternalStore } from "react";
import type { MenuEntry } from "#/components/menu.tsx";
import type { Track } from "#/lib/api.ts";
import type { PhoneTab } from "#/lib/phone-tabs.ts";
import { useTracks } from "#/lib/queries.ts";

type SongId = Track["id"];
type PlaylistId = number;

/** Songs being chosen with a finger. */
export interface Choice {
	/** In the order they were picked. */
	chosen: ReadonlySet<SongId>;
	/** The playlist that asked for songs, if one did. */
	into: PlaylistId | null;
}

/** A song list on screen, as the bar of the chosen songs uses it. */
interface SongList {
	ids: readonly SongId[];
	/** What its page adds to the menu of songs, e.g. "Remove from playlist". */
	menuExtra: ((songs: readonly Track[]) => readonly MenuEntry[]) | undefined;
}

interface Offer {
	/** It is in details, over the page. */
	inDetails: boolean;
	list: RefObject<SongList>;
}

/**
 * What each of the phone's tabs is choosing. It belongs to the tab, not to a list: it goes on
 * through a search, a sort, the albums and artists opened from there, and a look at another tab,
 * until Done or something is done with the songs.
 */
const choices = new Map<PhoneTab, Choice>();
let offers: readonly Offer[] = [];
const listeners = new Set<() => void>();

function tell() {
	for (const listener of listeners) {
		listener();
	}
}

const subscribe = (listener: () => void) => {
	listeners.add(listener);
	return () => void listeners.delete(listener);
};

export const choiceIn = (tab: PhoneTab | null): Choice | null => (tab && choices.get(tab)) ?? null;

/** Starts choosing in `tab`, or goes on with what it has chosen already. */
export function startChoosing(
	tab: PhoneTab,
	{ songs = [], into = null }: { songs?: readonly SongId[]; into?: PlaylistId | null } = {},
) {
	choices.set(tab, { chosen: new Set([...(choiceIn(tab)?.chosen ?? []), ...songs]), into });
	tell();
}

/** Adds `songs` to what `tab` has chosen. */
export function chooseSongs(tab: PhoneTab, songs: readonly SongId[]) {
	startChoosing(tab, { songs, into: choiceIn(tab)?.into ?? null });
}

/** Chooses a song, or lets go of it. */
export function toggleChosen(tab: PhoneTab, song: SongId) {
	const { chosen, into } = choiceIn(tab) ?? { chosen: new Set(), into: null };
	const next = new Set(chosen);
	if (!next.delete(song)) {
		next.add(song);
	}
	choices.set(tab, { chosen: next, into });
	tell();
}

export function stopChoosing(tab: PhoneTab) {
	choices.delete(tab);
	tell();
}

/** What `tab` is choosing; null while it is not. */
export function useChoice(tab: PhoneTab | null): Choice | null {
	const read = () => choiceIn(tab);
	return useSyncExternalStore(subscribe, read, read);
}

/** The songs of a choice as the library has them now, also those no list on screen shows. */
export function useChosenSongs(choice: Choice | null): readonly Track[] {
	const library = useTracks().data;
	const chosen = choice?.chosen;
	return useMemo(() => {
		if (!chosen || chosen.size === 0) {
			return [];
		}
		const byId = new Map((library ?? []).map((t) => [t.id, t]));
		return [...chosen].flatMap((id) => byId.get(id) ?? []);
	}, [library, chosen]);
}

/** Lets the bar of the chosen songs take all of `list`, while it is drawn and has `on`. */
export function useOfferSongs(on: boolean, inDetails: boolean, list: SongList) {
	const latest = useRef(list);
	latest.current = list;
	useEffect(() => {
		if (!on) {
			return undefined;
		}
		const offer: Offer = { inDetails, list: latest };
		offers = [...offers, offer];
		tell();
		return () => {
			offers = offers.filter((other) => other !== offer);
			tell();
		};
	}, [on, inDetails]);
}

/** The song list in front: the details' while they cover the page, else the page's. */
export function useSongListInFront(inDetails: boolean): RefObject<SongList> | null {
	const read = () => offers.findLast((offer) => offer.inDetails === inDetails)?.list ?? null;
	return useSyncExternalStore(subscribe, read, read);
}
