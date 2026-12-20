import { useCallback, useMemo, useState } from "react";
import { usePhoneNav } from "#/context/phone-nav.ts";
import type { Track } from "#/lib/api.ts";
import {
	chooseSongs,
	stopChoosing,
	toggleChosen,
	useChoice,
	useChosenSongs,
} from "#/lib/choosing-songs.ts";
import { applyClick, EMPTY_SELECTION, type Selection } from "#/lib/selection.ts";
import { usePhoneLayout, useTouch } from "#/lib/use-phone-layout.ts";

export interface ClickModifiers {
	shiftKey: boolean;
	metaKey: boolean;
	ctrlKey: boolean;
}

export interface TrackSelection {
	/** Selected ids: those still in the list, or on a phone all its tab has chosen. */
	selected: ReadonlySet<number>;
	/** The selected songs. */
	songs: readonly Track[];
	/** Songs are being chosen, so with a finger a tap chooses one instead of playing it. */
	choosing: boolean;
	click: (id: number, mods: ClickModifiers) => void;
	toggle: (id: number) => void;
	selectAll: () => void;
	clear: () => void;
}

/**
 * What is selected in a list of `tracks`: what its tab is choosing on a phone, the list's own
 * selection elsewhere.
 */
export function useTrackSelection(tracks: readonly Track[]): TrackSelection {
	const own = useOwnSelection(tracks);
	return useTabSelection(tracks) ?? own;
}

const NOTHING: ReadonlySet<number> = new Set();

function useTabSelection(tracks: readonly Track[]): TrackSelection | null {
	const nav = usePhoneNav();
	const phone = usePhoneLayout();
	const touch = useTouch();
	const tab = nav && phone && touch ? nav.tab : null;
	const choice = useChoice(tab);
	const songs = useChosenSongs(choice);
	return useMemo(
		() =>
			tab && {
				selected: choice?.chosen ?? NOTHING,
				songs,
				choosing: choice !== null,
				click: (id) => toggleChosen(tab, id),
				toggle: (id) => toggleChosen(tab, id),
				selectAll: () =>
					chooseSongs(
						tab,
						tracks.map((t) => t.id),
					),
				clear: () => stopChoosing(tab),
			},
		[tab, choice, songs, tracks],
	);
}

/** Finder-style multi-select over `tracks` (order matters for shift ranges). */
function useOwnSelection(tracks: readonly Track[]): TrackSelection {
	const [state, setState] = useState<Selection>(EMPTY_SELECTION);
	const ids = useMemo(() => tracks.map((t) => t.id), [tracks]);

	const selected = useMemo(() => {
		const present = new Set(ids);
		return new Set([...state.selected].filter((id) => present.has(id)));
	}, [ids, state.selected]);

	const click = useCallback(
		(id: number, mods: ClickModifiers) =>
			setState((prev) =>
				applyClick(prev, ids, id, { shift: mods.shiftKey, toggle: mods.metaKey || mods.ctrlKey }),
			),
		[ids],
	);
	const toggle = useCallback(
		(id: number) => setState((prev) => applyClick(prev, ids, id, { shift: false, toggle: true })),
		[ids],
	);
	const selectAll = useCallback(() => setState({ selected: new Set(ids), anchor: null }), [ids]);
	const clear = useCallback(() => setState(EMPTY_SELECTION), []);

	const songs = useMemo(() => tracks.filter((t) => selected.has(t.id)), [tracks, selected]);

	return { selected, songs, choosing: selected.size > 0, click, toggle, selectAll, clear };
}
