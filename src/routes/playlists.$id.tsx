import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { ListMusic, ListX, X } from "lucide-react";
import { useMemo, useState } from "react";
import { ConfirmDialog } from "#/components/confirm-dialog.tsx";
import { useJellyfinMenu } from "#/components/jellyfin-menu.tsx";
import { Loaded, SongsPlaceholder } from "#/components/loaded.tsx";
import { EmptyState, ErrorLine } from "#/components/page.tsx";
import { CollectionHeader } from "#/components/page-header.tsx";
import { usePhonePlaylistMenu } from "#/components/phone/phone-playlists.tsx";
import { PlaylistSleeve } from "#/components/playlist-sleeve.tsx";
import { Screen } from "#/components/screen.tsx";
import {
	HeaderSongSort,
	SelectableTrackList,
	useChooseSongsEntry,
	useSongSort,
} from "#/components/selectable-track-list.tsx";
import { usePageSharing } from "#/components/sharing-control.tsx";
import { Button } from "#/components/ui/button.tsx";
import { useLeavePage } from "#/context/phone-nav.ts";
import { useSayFailed, useUndo } from "#/context/undo-context.ts";
import { deletePlaylist, listPlaylists, playlistTracks, renamePlaylist } from "#/lib/api.ts";
import { startChoosing } from "#/lib/choosing-songs.ts";
import { exportNameOf } from "#/lib/export-name.ts";
import { duration } from "#/lib/format.ts";
import { PAGE_SIDES } from "#/lib/page-layout.ts";
import { useLibraryView, useSetExportName } from "#/lib/queries.ts";
import { removeTracksFromPlaylist } from "#/lib/use-add-to-playlist.ts";
import { usePhoneLayout } from "#/lib/use-phone-layout.ts";
import { shareablePlaylist } from "#/lib/use-playlist-menu.tsx";
import { cn } from "#/lib/utils.ts";

export const Route = createFileRoute("/playlists/$id")({ component: PlaylistPage });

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
			void navigate({ to: "/" }).then(() => startChoosing(playlist.name));
		}
	};
	const seconds = list.reduce((n, t) => n + (t.durationMs ?? 0), 0) / 1000;
	const sort = useSongSort(list, "Playlist order");
	// Each song keeps its side number from the playlist's order, however the list is sorted.
	const places = useMemo(() => new Map(list.map((t, i) => [t.id, i])), [list]);

	return (
		<Screen
			header={
				<CollectionHeader
					what="playlist"
					sort={<HeaderSongSort songs={list.length} sort={sort} />}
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
					phoneMenu={
						playlist && [chooseSongs, ...jellyfinMenu, "separator", ...phoneMenu.entries(playlist)]
					}
					exportName={exportNameOf("playlist", playlist, title, exportName.mutate)}
					sharing={sharing.control}
				/>
			}
		>
			<div>
				{[remove, rename, destroy, exportName].map(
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
								{phone
									? "Pick songs from your Library."
									: "Right-click songs in the library to add them."}
							</EmptyState>
						) : (
							<>
								<PlaylistSleeve name={title} songs={list} shown={sort.sorted} />
								<SelectableTrackList
									tracks={list}
									placeOf={(t) => places.get(t.id)}
									listOrder="Playlist order"
									sort={sort.sort}
									onSortChange={sort.setSort}
									hideSortMenu
									menuExtra={(ts) => [
										{
											label:
												ts.length === 1
													? "Remove from playlist"
													: `Remove ${ts.length} from playlist`,
											icon: <ListX />,
											destructive: true,
											onSelect: () => remove.mutate(ts.map((t) => t.id)),
										},
									]}
									renderAction={(t) => (
										// Shown on hover or focus, so a long playlist is not a column of "Remove".
										<Button
											variant="ghost"
											size="icon-sm"
											aria-label={`Remove ${t.title} from playlist`}
											data-hint="Remove from playlist"
											className="text-muted-foreground opacity-0 hover:text-destructive focus-visible:opacity-100 group-hover:opacity-100"
											onClick={(e) => {
												e.stopPropagation();
												remove.mutate([t.id]);
											}}
										>
											<X />
										</Button>
									)}
								/>
							</>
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
