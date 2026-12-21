import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import {
	useCallback,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
	useSyncExternalStore,
} from "react";
import { listPlaylists, listTags, playlistTracks, type Track } from "#/lib/api.ts";
import {
	type AddressFollow,
	type BrowseCursor,
	type BrowseHold,
	type BrowseList,
	browseLists,
	cursorFor,
	followAddress,
	type ListKey,
	performSearch,
	START_HOLD,
	stepHold,
} from "#/lib/perform-browse.ts";
import { useTracks } from "#/lib/queries.ts";
import { useStoredOrders } from "#/lib/sidebar-order.ts";
import { EMPTY_RULES } from "#/lib/smart-rules.ts";
import { trackHasTag } from "#/lib/tag-tree.ts";
import { useSmartPlaylists, useSmartPreview } from "#/lib/use-smart.ts";

const NO_TRACKS: readonly Track[] = [];

/** The lists the browser offers, read and ordered as the sidebar shows them. */
export function useBrowseLists(): BrowseList[] {
	const playlists = useQuery({ queryKey: ["playlists"], queryFn: listPlaylists });
	const smart = useSmartPlaylists();
	const tags = useQuery({ queryKey: ["tags"], queryFn: listTags });
	const orders = useStoredOrders();
	return useMemo(
		() => browseLists(playlists.data ?? [], smart.data ?? [], tags.data ?? [], orders),
		[playlists.data, smart.data, tags.data, orders],
	);
}

/** The songs of the open list, in the order it keeps them. */
export function useBrowseSongs(list: BrowseList | undefined): readonly Track[] {
	const library = useTracks().data ?? NO_TRACKS;
	const playlist = useQuery({
		queryKey: ["playlist-tracks", list?.kind === "playlist" ? list.id : -1],
		queryFn: () => playlistTracks(list?.kind === "playlist" ? list.id : -1),
		enabled: list?.kind === "playlist",
	});
	const smart = useSmartPreview(
		list?.kind === "smart" ? list.rules : EMPTY_RULES,
		list?.kind === "smart",
	);
	return useMemo(() => {
		switch (list?.kind) {
			case undefined:
				return NO_TRACKS;
			case "library":
				return library;
			case "playlist":
				return playlist.data ?? NO_TRACKS;
			case "smart": {
				const byId = new Map(library.map((track) => [track.id, track]));
				return (smart.data?.trackIds ?? []).flatMap((id) => byId.get(id) ?? []);
			}
			case "tag":
				return library.filter((track) => trackHasTag(track, list.path));
		}
	}, [list, library, playlist.data, smart.data]);
}

/**
 * Perform's highlight among `lists`, starting in `open`, the list the address names. `move` takes
 * each step from the one before it at once, so turns of the knob that arrive between two drawings
 * of the page all count, and the address follows the open list. A list the address names from
 * outside (a sidebar row, Back) opens at its top.
 */
export function useBrowseHold(
	open: ListKey,
	lists: readonly BrowseList[],
): {
	/** The highlight as the page draws it. */
	cursor: BrowseCursor;
	/** The highlight now, with every step taken since the page was last drawn. */
	latest: () => BrowseCursor;
	/** Moves the highlight by `step`; false when it does not move. */
	move: (step: (cursor: BrowseCursor) => BrowseCursor) => boolean;
} {
	const navigate = useNavigate();
	const [hold, setHold] = useState<BrowseHold>(() => ({ ...START_HOLD, list: open }));
	const follow = useRef<AddressFollow>({ hold, asked: [] });
	const shownLists = useRef(lists);
	shownLists.current = lists;
	const move = useCallback(
		(step: (cursor: BrowseCursor) => BrowseCursor) => {
			const was = follow.current;
			const next = stepHold(was.hold, shownLists.current, step);
			if (next === was.hold) {
				return false;
			}
			const opened = next.list !== was.hold.list;
			follow.current = { hold: next, asked: opened ? [...was.asked, next.list] : was.asked };
			setHold(next);
			if (opened) {
				// The router would put back every scroll from before the step once it lands, taking
				// the sidebar's row it just scrolled into view back out of it.
				void navigate({
					to: "/perform",
					search: performSearch(next.list),
					replace: true,
					resetScroll: false,
				});
			}
			return true;
		},
		[navigate],
	);
	useLayoutEffect(() => {
		follow.current = followAddress(follow.current, open);
		setHold(follow.current.hold);
	}, [open]);
	const latest = useCallback(() => cursorFor(follow.current.hold, shownLists.current), []);
	return { cursor: cursorFor(hold, lists), latest, move };
}

/** Whether Perform's highlight is in the lists, which the sidebar shows. */
let inLists = false;
const listeners = new Set<() => void>();

/** Perform tells the sidebar where its highlight is; false once Perform closes. */
export function setBrowsingLists(on: boolean) {
	if (on === inLists) {
		return;
	}
	inLists = on;
	for (const listener of listeners) {
		listener();
	}
}

/** True while Perform's highlight is in the lists: the sidebar's current row then holds it. */
export function useBrowsingLists(): boolean {
	return useSyncExternalStore(
		(listener) => {
			listeners.add(listener);
			return () => listeners.delete(listener);
		},
		() => inLists,
		() => inLists,
	);
}
