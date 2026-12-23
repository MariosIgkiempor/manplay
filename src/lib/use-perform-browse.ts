import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import {
	useCallback,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
	useSyncExternalStore,
} from "react";
import {
	type Browse,
	listPlaylists,
	playlistTracks,
	smartPlaylistPreview,
	type Track,
} from "#/lib/api.ts";
import {
	isSmartFoldOpen,
	openSmartFolds,
	setSmartFoldOpen,
	useOpenSmartFolds,
} from "#/lib/open-smart-folds.ts";
import {
	type AddressFollow,
	type BrowseCursor,
	type BrowseHold,
	type BrowseKey,
	type BrowseList,
	type BrowseStep,
	browseLists,
	cursorFor,
	foldedBy,
	followAddress,
	type ListKey,
	performSearch,
	START_HOLD,
	shownLists,
	songsOnce,
	stepHold,
} from "#/lib/perform-browse.ts";
import { useTracks } from "#/lib/queries.ts";
import { useStoredOrders } from "#/lib/sidebar-order.ts";
import { EMPTY_RULES } from "#/lib/smart-rules.ts";
import { trackHasTag } from "#/lib/tag-tree.ts";
import { useLibraryTags } from "#/lib/use-library-tags.ts";
import { useSmartPlaylists, useSmartPreview, useSmartRowTree } from "#/lib/use-smart.ts";

const NO_TRACKS: readonly Track[] = [];

/** Every list the browser offers, read and ordered as the sidebar shows them, folded ones too. */
export function useBrowseLists(): readonly BrowseList[] {
	const playlists = useQuery({ queryKey: ["playlists"], queryFn: listPlaylists });
	const smart = useSmartPlaylists();
	const smartTree = useSmartRowTree();
	const tags = useLibraryTags();
	const orders = useStoredOrders();
	return useMemo(
		() =>
			browseLists(
				{
					playlists: playlists.data ?? [],
					smart: smart.data ?? [],
					smartTree: smartTree.data ?? [],
					tags: tags.data ?? [],
				},
				orders,
			),
		[playlists.data, smart.data, smartTree.data, tags.data, orders],
	);
}

/** The songs of the open list, in the order it keeps them. */
export interface BrowseSongs {
	songs: readonly Track[];
	/** False while they are still another list's, shown until this one's are read. */
	settled: boolean;
}

export function useBrowseSongs(list: BrowseList | undefined): BrowseSongs {
	const library = useTracks().data ?? NO_TRACKS;
	const playlist = useQuery({
		queryKey: ["playlist-tracks", list?.kind === "playlist" ? list.id : -1],
		queryFn: () => playlistTracks(list?.kind === "playlist" ? list.id : -1),
		enabled: list?.kind === "playlist",
	});
	const smartRules = list?.kind === "smart" || list?.kind === "smartTag" ? list.rules : null;
	const smart = useSmartPreview(smartRules ?? EMPTY_RULES, smartRules !== null);
	const folderRules = list?.kind === "folder" ? list.rules : [];
	const folder = useQuery({
		// Below the previews, so whatever refreshes them refreshes this.
		queryKey: ["smart-preview", "folder", folderRules],
		queryFn: async () => {
			const previews = await Promise.all(folderRules.map((rules) => smartPlaylistPreview(rules)));
			return songsOnce(previews.map((preview) => preview.trackIds));
		},
		placeholderData: keepPreviousData,
		enabled: list?.kind === "folder",
	});
	const songs = useMemo(() => {
		const byId = (ids: readonly number[] | undefined) => {
			const tracks = new Map(library.map((track) => [track.id, track]));
			return (ids ?? []).flatMap((id) => tracks.get(id) ?? []);
		};
		switch (list?.kind) {
			case undefined:
				return NO_TRACKS;
			case "library":
				return library;
			case "playlist":
				return playlist.data ?? NO_TRACKS;
			case "smart":
			case "smartTag":
				return byId(smart.data?.trackIds);
			case "folder":
				return byId(folder.data);
			case "tag":
				return library.filter((track) => trackHasTag(track, list.path));
		}
	}, [list, library, playlist.data, smart.data, folder.data]);
	const kept =
		(smartRules !== null && smart.isPlaceholderData) ||
		(list?.kind === "folder" && folder.isPlaceholderData);
	return { songs, settled: !kept };
}

/** Where the highlight is, and the list it is on or in. */
export interface BrowseAt {
	cursor: BrowseCursor;
	list: BrowseList | undefined;
}

/**
 * Perform's highlight among the lists of `all` that show, starting in `open`, the list the address
 * names. `move` takes each step from the one before it at once, so turns of the knob that arrive
 * between two drawings of the page all count, and the address follows the open list. A list the
 * address names from outside (a sidebar row, Back) opens at its top.
 */
export function useBrowseHold(
	open: ListKey,
	all: readonly BrowseList[],
): BrowseAt & {
	/** The highlight now, with every step taken since the page was last drawn. */
	latest: () => BrowseAt;
	/** Moves the highlight by `step`; false when it does not move. */
	move: (step: BrowseStep) => boolean;
	/** Opens or closes the folder or tag the highlight is on, when that is what `action` does there. */
	fold: (action: Browse | BrowseKey) => boolean;
} {
	const navigate = useNavigate();
	const openFolds = useOpenSmartFolds();
	const [hold, setHold] = useState<BrowseHold>(() => ({ ...START_HOLD, list: open }));
	const follow = useRef<AddressFollow>({ hold, asked: [] });
	const everyList = useRef(all);
	everyList.current = all;
	const latest = useCallback((): BrowseAt => {
		const now = follow.current.hold;
		const lists = shownLists(everyList.current, openSmartFolds(), now.list);
		const cursor = cursorFor(now, lists);
		return { cursor, list: lists[cursor.list] };
	}, []);
	const move = useCallback(
		(step: BrowseStep) => {
			const was = follow.current;
			const lists = shownLists(everyList.current, openSmartFolds(), was.hold.list);
			const next = stepHold(was.hold, lists, step);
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
	const fold = useCallback(
		(action: Browse | BrowseKey) => {
			const at = latest();
			const key = at.list?.fold ?? null;
			if (key === null) {
				return false;
			}
			const opens = foldedBy(action, at.cursor.pane, at.list, isSmartFoldOpen(key));
			if (opens === null) {
				return false;
			}
			setSmartFoldOpen(key, opens);
			return true;
		},
		[latest],
	);
	useLayoutEffect(() => {
		follow.current = followAddress(follow.current, open);
		setHold(follow.current.hold);
	}, [open]);
	const lists = useMemo(() => shownLists(all, openFolds, hold.list), [all, openFolds, hold.list]);
	const cursor = cursorFor(hold, lists);
	return { cursor, list: lists[cursor.list], latest, move, fold };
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
