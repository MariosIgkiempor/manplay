import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { ListMusic, ListPlus, ListX } from "lucide-react";
import { useMemo, useState } from "react";
import { flushSync } from "react-dom";
import { ConfirmDialog } from "#/components/confirm-dialog.tsx";
import { useJellyfinMenu } from "#/components/jellyfin-menu.tsx";
import {
	HeaderSongSort,
	LibrarySongs,
	useChooseSongsEntry,
	useSongSort,
} from "#/components/library-songs.tsx";
import { Loaded, SongsPlaceholder } from "#/components/loaded.tsx";
import { EmptyState, ErrorLine } from "#/components/page.tsx";
import { CollectionHeader } from "#/components/page-header.tsx";
import { usePhonePlaylistMenu } from "#/components/phone/phone-playlists.tsx";
import { Screen } from "#/components/screen.tsx";
import { usePageSharing } from "#/components/sharing-control.tsx";
import { SongList } from "#/components/song-list.tsx";
import { Button } from "#/components/ui/button.tsx";
import { useLeavePage } from "#/context/phone-nav.ts";
import { useSayFailed, useUndo } from "#/context/undo-context.ts";
import {
	deletePlaylist,
	listPlaylists,
	moveInPlaylist,
	playlistTracks,
	renamePlaylist,
	type Track,
} from "#/lib/api.ts";
import { startChoosing } from "#/lib/choosing-songs.ts";
import { exportNameOf } from "#/lib/export-name.ts";
import { duration } from "#/lib/format.ts";
import { movedAfter } from "#/lib/list-reorder.ts";
import { PAGE_SIDES } from "#/lib/page-layout.ts";
import { useLibraryView, useSetExportName } from "#/lib/queries.ts";
import { undoMoveInPlaylist } from "#/lib/undo-entries.ts";
import { removeTracksFromPlaylist } from "#/lib/use-add-to-playlist.ts";
import { usePhoneLayout } from "#/lib/use-phone-layout.ts";
import { shareablePlaylist } from "#/lib/use-playlist-menu.tsx";
import { cn } from "#/lib/utils.ts";

export const Route = createFileRoute("/playlists/$id")({ component: PlaylistPage });

/** Songs of the playlist going right after `after` (`null`: first), and its order before. */
interface SongsMove {
	moved: readonly number[];
	after: number | null;
	before: readonly number[];
}

function PlaylistPage() {
	const { id } = Route.useParams();
	const playlistId = Number(id);
	const queryClient = useQueryClient();
	const navigate = useNavigate();
	const leavePage = useLeavePage();
	const { record } = useUndo();
	const phone = usePhoneLayout();

	const playlists = useQuery({ queryKey: ["playlists"], queryFn: listPlaylists });
	const tracks = useQuery({
		queryKey: ["playlist-tracks", playlistId],
		queryFn: () => playlistTracks(playlistId),
	});
	const playlist = playlists.data?.find((p) => p.id === playlistId);
	const title = playlist?.name ?? "Playlist";
	const exportName = useSetExportName("playlist", playlist?.id ?? null);

	const refresh = async () => {
		await queryClient.invalidateQueries({ queryKey: ["playlists"] });
		await queryClient.invalidateQueries({ queryKey: ["playlist-tracks", playlistId] });
	};
	const sayFailed = useSayFailed();
	const remove = useMutation({
		mutationFn: (trackIds: readonly number[]) =>
			removeTracksFromPlaylist(
				{ id: playlistId, name: playlist?.name ?? "playlist" },
				trackIds,
				record,
			),
		onError: sayFailed("Could not remove from the playlist"),
		onSuccess: refresh,
	});
	const move = useMutation({
		mutationFn: async ({ moved, after, before }: SongsMove) => {
			await moveInPlaylist(playlistId, moved, after);
			const undo = undoMoveInPlaylist(playlistId, title, before, moved);
			if (undo) {
				record(undo);
			}
		},
		onError: sayFailed("Could not move the songs"),
		onSettled: refresh,
	});
	/** The songs are in their new place at once, for the dragged card to land on; the save follows. */
	const moveSongs = (songs: readonly Track[], after: Track | null) => {
		const moved = songs.map((t) => t.id);
		const before = list.map((t) => t.id);
		if (movedAfter(before, moved, after?.id ?? null).every((song, at) => song === before[at])) {
			return;
		}
		flushSync(() =>
			queryClient.setQueryData<Track[]>(["playlist-tracks", playlistId], (was) => {
				const byId = new Map(was?.map((t) => [t.id, t]));
				return (
					was &&
					movedAfter([...byId.keys()], moved, after?.id ?? null).flatMap(
						(song) => byId.get(song) ?? [],
					)
				);
			}),
		);
		move.mutate({ moved, after: after?.id ?? null, before });
	};
	const rename = useMutation({
		mutationFn: (name: string) => renamePlaylist(playlistId, name),
		onError: sayFailed("Could not rename the playlist"),
		onSuccess: refresh,
	});
	const destroy = useMutation({
		mutationFn: () => deletePlaylist(playlistId),
		onError: sayFailed("Could not delete the playlist"),
		// The page leaves first, so what scrolls away is the playlist, not the page for a missing one.
		onSuccess: async () => {
			await leavePage(() => navigate({ to: "/" }));
			await queryClient.invalidateQueries({ queryKey: ["playlists"] });
		},
	});

	const [confirming, setConfirming] = useState(false);
	const list = tracks.data ?? [];
	const jellyfinMenu = useJellyfinMenu(playlist ? { kind: "playlist", id: playlist.id } : null);
	const sharing = usePageSharing(playlist ? shareablePlaylist(playlist) : null);
	const phoneMenu = usePhonePlaylistMenu();
	const chooseSongs = useChooseSongsEntry(list.length);
	const { setView } = useLibraryView();
	const pickSongs = () => {
		if (playlist) {
			setView("songs");
			void navigate({ to: "/" }).then(() => startChoosing("library", { into: playlist.id }));
		}
	};
	const seconds = list.reduce((n, t) => n + (t.durationMs ?? 0), 0) / 1000;
	const sort = useSongSort(list, "Playlist order");
	// Each song keeps its number from the playlist's order, however the list is sorted.
	const places = useMemo(() => new Map(list.map((t, i) => [t.id, i])), [list]);

	return (
		<Screen
			header={
				<CollectionHeader
					what="playlist"
					sort={<HeaderSongSort songs={tracks.data?.length ?? null} sort={sort} />}
					title={title}
					meta={
						tracks.data && (
							<>
								<span>
									{list.length} {list.length === 1 ? "song" : "songs"}
								</span>
								{seconds >= 1 && <span>{duration(seconds)}</span>}
								{sharing.mark}
							</>
						)
					}
					tracks={sort.sorted}
					onRename={(name) => rename.mutate(name)}
					onDelete={() => setConfirming(true)}
					menuExtra={jellyfinMenu}
					choose={chooseSongs}
					phoneMenu={
						playlist && [
							{ label: "Add songs", icon: <ListPlus />, onSelect: pickSongs },
							...jellyfinMenu,
							"separator",
							...phoneMenu.entries(playlist),
						]
					}
					exportName={exportNameOf("playlist", playlist, title, exportName.mutate)}
					badge={sharing.control}
				/>
			}
		>
			<div>
				{[remove, move, rename, destroy, exportName].map(
					(m) =>
						m.isError &&
						!phone && (
							<ErrorLine key={m.submittedAt} className={cn(PAGE_SIDES, "py-3")}>
								{String(m.error)}
							</ErrorLine>
						),
				)}
				<Loaded queries={[tracks]} what="this playlist" placeholder={<SongsPlaceholder />}>
					{() =>
						list.length === 0 ? (
							<EmptyState
								icon={<ListMusic />}
								title="This playlist is empty"
								action={phone && <Button onClick={pickSongs}>Add songs</Button>}
							>
								{!phone && "Right-click songs in the library to add them."}
							</EmptyState>
						) : (
							<LibrarySongs songs={sort.sorted}>
								<SongList.Remove
									from="playlist"
									icon={<ListX />}
									onRemove={(some) => remove.mutate(some.map((t) => t.id))}
								/>
								{sort.sort.key === "list" && <SongList.Reorder onMove={moveSongs} />}
								<SongList.Rows>
									<SongList.Number of={(t) => places.get(t.id)} />
									<SongList.Cover />
									<SongList.Lines />
								</SongList.Rows>
							</LibrarySongs>
						)
					}
				</Loaded>
			</div>
			{phone && phoneMenu.dialogs}
			{confirming && (
				<ConfirmDialog
					title={`Delete playlist “${playlist?.name ?? ""}”?`}
					confirmLabel="Delete playlist"
					destructive
					busy={destroy.isPending}
					onCancel={() => setConfirming(false)}
					onConfirm={() => {
						setConfirming(false);
						destroy.mutate();
					}}
				>
					The songs stay in your library.
				</ConfirmDialog>
			)}
		</Screen>
	);
}
