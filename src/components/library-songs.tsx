import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ListChecks } from "lucide-react";
import { type ReactNode, useMemo, useRef, useState } from "react";
import type { HeaderMenuEntry } from "#/components/header-menu.tsx";
import { ErrorLine } from "#/components/page.tsx";
import { SongList } from "#/components/song-list.tsx";
import { SortMenu } from "#/components/sort-menu.tsx";
import { usePhoneNav } from "#/context/phone-nav.ts";
import { useUndo } from "#/context/undo-context.ts";
import { type Track, untagTrack } from "#/lib/api.ts";
import { startChoosing, useChoice } from "#/lib/choosing-songs.ts";
import { useScreenState } from "#/lib/screen-memory.ts";
import { type ListSort, type SongSort, songSortOptions, sortSongs } from "#/lib/sorting.ts";
import { undoUntag } from "#/lib/undo-entries.ts";
import { usePhoneLayout } from "#/lib/use-phone-layout.ts";
import { useTrackEdit } from "#/lib/use-track-edit.ts";

/** A song list's sort, kept by a page that shows the sort menu in its header, and the songs in it. */
export function useSongSort(songs: readonly Track[], listOrder?: string) {
	const [sort, setSort] = useScreenState<ListSort<SongSort>>(
		"song-sort",
		listOrder ? { key: "list", desc: false } : { key: "title", desc: false },
	);
	// The page's Play plays the songs in the order the list shows them.
	const sorted = useMemo(() => sortSongs(songs, sort), [songs, sort]);
	return { sort, setSort, options: songSortOptions(listOrder), sorted };
}

/**
 * The sort menu for a page header's button group; nothing with fewer than two songs to sort. It keeps
 * its place while the songs are read (`songs` undefined), so the header does not move once they are.
 */
export function HeaderSongSort({
	songs,
	sort,
}: {
	songs: readonly unknown[] | undefined;
	sort: ReturnType<typeof useSongSort>;
}) {
	// Once shown it keeps its place, so the buttons beside it stay where they are.
	const shown = useRef(false);
	shown.current ||= songs !== undefined && songs.length > 1;
	if (songs !== undefined && !shown.current) {
		return null;
	}
	return (
		<SortMenu
			options={sort.options}
			value={sort.sort}
			onChange={sort.setSort}
			disabled={songs !== undefined && songs.length < 2}
			segment
		/>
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
	const untag = useMutation({
		mutationFn: async ({ name, trackId }: { name: string; trackId: number }) => {
			await untagTrack(name, trackId);
			record(undoUntag(name, trackId));
		},
		onSuccess: async () => {
			await queryClient.invalidateQueries({ queryKey: ["tracks"] });
			await queryClient.invalidateQueries({ queryKey: ["playlist-tracks"] });
			await queryClient.invalidateQueries({ queryKey: ["tags"] });
		},
	});
	const [editError, setEditError] = useState<string | null>(null);
	return (
		<div data-song-list="" className="space-y-3">
			{untag.isError && <ErrorLine>{String(untag.error)}</ErrorLine>}
			{editError && <ErrorLine>Could not save: {editError}</ErrorLine>}
			<SongList songs={songs} empty={empty}>
				<SongList.Select />
				<SongList.DragOut />
				<SongList.Paint />
				<SongList.Opens />
				<SongList.Sync />
				<SongList.Pages />
				<SongList.Menu />
				<SongList.Edit
					save={(track, field, value) => {
						setEditError(null);
						saveEdit(track, field, value).catch((e: unknown) => setEditError(String(e)));
					}}
					untag={(track, name) => untag.mutate({ name, trackId: track.id })}
				/>
				{children}
				<SongList.Status />
			</SongList>
		</div>
	);
}
