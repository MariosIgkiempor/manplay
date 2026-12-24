import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ListChecks } from "lucide-react";
import { type ReactNode, useCallback, useMemo, useRef, useState } from "react";
import type { HeaderMenuEntry } from "#/components/header-menu.tsx";
import { ListBar } from "#/components/list-bar.tsx";
import { EmptyState, ErrorLine } from "#/components/page.tsx";
import { SongList } from "#/components/song-list.tsx";
import { usePhoneNav } from "#/context/phone-nav.ts";
import { useUndo } from "#/context/undo-context.ts";
import { type Track, untagTrack } from "#/lib/api.ts";
import { startChoosing, useChoice } from "#/lib/choosing-songs.ts";
import { useScreenState } from "#/lib/screen-memory.ts";
import { filterTracks, NO_SEARCH, type PlaylistMembers } from "#/lib/search.ts";
import { type ListSort, type SongSort, songSortOptions, sortSongs } from "#/lib/sorting.ts";
import { undoUntag } from "#/lib/undo-entries.ts";
import { usePhoneLayout } from "#/lib/use-phone-layout.ts";
import { type InlineField, useTrackEdit } from "#/lib/use-track-edit.ts";

/** A search typed on one item's page; another item's page starts without it. */
interface TypedSearch {
	of: string;
	text: string;
}

/**
 * The songs of a playlist, a tag or a card as its bar (`SongsBar`) has them listed: narrowed by the
 * text typed there, matched as the library's search does, and in the order picked there. The
 * page's figures and its Play follow `shown`.
 */
export function useListedSongs({
	of,
	songs,
	expected,
	listOrder,
}: {
	/** Whose songs they are: what is typed for one item is not for the next. */
	of: string;
	/** Undefined while they are read. */
	songs: readonly Track[] | undefined;
	/** How many there will be, where that is known before they are read. */
	expected?: number | undefined;
	/** The name of the songs' own order, for a list that has one. */
	listOrder?: string;
}) {
	const [sort, setSort] = useScreenState<ListSort<SongSort>>(
		"song-sort",
		listOrder ? { key: "list", desc: false } : { key: "title", desc: false },
	);
	const [typed, setTyped] = useScreenState<TypedSearch>("song-search", { of, text: "" });
	const text = typed.of === of ? typed.text : "";
	if (typed.of !== of) {
		// Forgotten on leaving, so coming back to the first item shows all of it.
		setTyped({ of, text: "" });
	}
	const shown = useMemo(
		() => sortSongs(filterTracks(songs ?? [], NO_SEARCH, text, NO_MEMBERS, null), sort),
		[songs, text, sort],
	);
	// Once over the list the bar stays there, so taking songs out does not move the rest.
	const barOf = useRef<string | null>(null);
	if (Math.max(songs?.length ?? expected ?? 2, 0) > 1) {
		barOf.current = of;
	}
	return {
		sort,
		setSort,
		options: songSortOptions(listOrder),
		text,
		setText: (next: string) => setTyped({ of, text: next }),
		shown,
		/** What to say when the search found none of them. */
		noMatch: text !== "" && songs !== undefined && songs.length > 0 && (
			<EmptyState kind="search" query={text} title="No match" />
		),
		/** Whether there is anything to search or sort. */
		hasBar: barOf.current === of,
		/** Every song shows, in the list's own order, so one can be moved to another place in it. */
		inListOrder: sort.key === "list" && text === "",
	};
}

const NO_MEMBERS: PlaylistMembers = new Map();

/** The bar over a list of songs: its search, what else narrows it (`children`), and its sort. */
export function SongsBar({
	list,
	pinned = true,
	className,
	children,
}: {
	list: ReturnType<typeof useListedSongs>;
	pinned?: boolean;
	className?: string;
	children?: ReactNode;
}) {
	// A choice of what is listed stays at hand with nothing to search.
	if (!(list.hasBar || children)) {
		return null;
	}
	return (
		<ListBar pinned={pinned} className={className}>
			{list.hasBar ? (
				<ListBar.Search
					value={list.text}
					onChange={list.setText}
					placeholder="Search these songs"
				/>
			) : (
				<ListBar.Space />
			)}
			{children}
			{list.hasBar && (
				<ListBar.Sort options={list.options} value={list.sort} onChange={list.setSort} />
			)}
		</ListBar>
	);
}

/** The row of a page's `⋯` that starts choosing its songs on a phone; none without songs. */
export function useChooseSongsEntry(songs: number): HeaderMenuEntry {
	const phone = usePhoneLayout();
	const tab = usePhoneNav()?.tab ?? null;
	const choosing = useChoice(tab) !== null;
	return (
		phone &&
		tab !== null &&
		songs > 0 &&
		!choosing && {
			label: "Select songs",
			alone: "Select",
			icon: <ListChecks />,
			onSelect: () => startChoosing(tab),
		}
	);
}

/**
 * The library's songs, in the order given: chosen, dragged, painted, opened, edited in place and
 * with the library's menu, a page at a time, their figures in the status bar. `children` add the
 * rows and what the place adds (a sort menu, a Remove), or tell a part otherwise
 * (`<SongList.Menu noGoTo />` on an album's card).
 */
export function LibrarySongs({
	songs,
	empty,
	children,
}: {
	songs: readonly Track[];
	empty?: ReactNode;
	children: ReactNode;
}) {
	const queryClient = useQueryClient();
	const saveEdit = useTrackEdit();
	const { record } = useUndo();
	const {
		mutate: untagSong,
		isError: untagFailed,
		error: untagError,
	} = useMutation({
		mutationFn: async ({ name, trackId }: { name: string; trackId: number }) => {
			await untagTrack(name, trackId);
			record(undoUntag(name, trackId));
		},
		onSuccess: () =>
			Promise.all(
				["tracks", "playlist-tracks", "tags"].map((key) =>
					queryClient.invalidateQueries({ queryKey: [key] }),
				),
			),
	});
	const [editError, setEditError] = useState<string | null>(null);
	// The same functions from render to render, or every row on screen would draw again with the page.
	const save = useCallback(
		(track: Track, field: InlineField, value: string) => {
			setEditError(null);
			saveEdit(track, field, value).catch((e: unknown) => setEditError(String(e)));
		},
		[saveEdit],
	);
	const untag = useCallback(
		(track: Track, name: string) => untagSong({ name, trackId: track.id }),
		[untagSong],
	);
	return (
		<div data-song-list="" className="space-y-3">
			{untagFailed && <ErrorLine>{String(untagError)}</ErrorLine>}
			{editError && <ErrorLine>Could not save: {editError}</ErrorLine>}
			<SongList songs={songs} empty={empty}>
				<SongList.Select />
				<SongList.DragOut />
				<SongList.Paint />
				<SongList.Opens />
				<SongList.Sync />
				<SongList.Pages />
				<SongList.Menu />
				<SongList.Edit save={save} untag={untag} />
				{children}
				<SongList.Status />
			</SongList>
		</div>
	);
}
