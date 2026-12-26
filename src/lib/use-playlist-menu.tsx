import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { CloudDownload, Copy, FileOutput, PencilLine, Play, Trash2 } from "lucide-react";
import { useState } from "react";
import { ConfirmDialog } from "#/components/confirm-dialog.tsx";
import type { HeaderMenuEntry } from "#/components/header-menu.tsx";
import type { ShareableItem } from "#/components/item-sharing.tsx";
import { useJellyfinRows } from "#/components/jellyfin-menu.tsx";
import { useRowMatch } from "#/components/sidebar-row.ts";
import { useLeavePage } from "#/context/phone-nav.ts";
import { usePlayer } from "#/context/player-context.ts";
import { useSayFailed } from "#/context/undo-context.ts";
import { useActionState } from "#/lib/action-state.ts";
import {
	addToPlaylist,
	createPlaylist,
	deletePlaylist,
	listPlaylists,
	type Playlist,
	playlistTracks,
	renamePlaylist,
	type Scope,
} from "#/lib/api.ts";
import { exportNameMenuLabel } from "#/lib/export-name.ts";
import { askPageEdit } from "#/lib/page-edit.ts";
import { useLibraryHome, useSetPlaylistKept } from "#/lib/queries.ts";
import { useItemSharing } from "#/lib/use-item-sharing.tsx";

/** The first free "<name> copy", "<name> copy 2", … */
function copyName(name: string, taken: readonly Playlist[]): string {
	const names = new Set(taken.map((p) => p.name.toLowerCase()));
	let candidate = `${name} copy`;
	for (let n = 2; names.has(candidate.toLowerCase()); n++) {
		candidate = `${name} copy ${n}`;
	}
	return candidate;
}

export const shareablePlaylist = (p: Playlist): ShareableItem => ({
	kind: "playlist",
	id: p.id,
	name: p.name,
	scope: p.scope ?? "shared",
});

/**
 * The library's playlists and what can be done to each, for every list of them and the playlist's
 * own page. Each names a playlist its own way, so Rename only asks for it.
 * Render `dialogs` once.
 */
export function usePlaylistMenu({ onRename }: { onRename: (p: Playlist) => void }) {
	const queryClient = useQueryClient();
	const navigate = useNavigate();
	const player = usePlayer();
	const matchRoute = useRowMatch();
	const leavePage = useLeavePage();
	const playlists = useQuery({ queryKey: ["playlists"], queryFn: listPlaylists });
	const sharing = useItemSharing();
	const jellyfinRows = useJellyfinRows();
	const streaming = useLibraryHome().data?.kind === "target";
	const setKept = useSetPlaylistKept();
	const [deleting, setDeleting] = useState<Playlist | null>(null);
	const open = matchRoute({ to: "/playlists/$id" });
	const openId = open ? Number(open.id) : null;

	const refresh = () => queryClient.invalidateQueries({ queryKey: ["playlists"] });
	const songsOf = (id: number) =>
		queryClient.fetchQuery({
			queryKey: ["playlist-tracks", id],
			queryFn: () => playlistTracks(id),
		});
	const goTo = (id: number) => navigate({ to: "/playlists/$id", params: { id: String(id) } });
	const sayFailed = useSayFailed();
	const rename = useMutation({
		mutationFn: ({ id, name }: { id: number; name: string }) => renamePlaylist(id, name),
		onError: sayFailed("Could not rename the playlist"),
		onSettled: refresh,
	});
	const duplicate = useMutation({
		mutationFn: async (p: Playlist) => {
			const songs = await songsOf(p.id);
			const id = await createPlaylist(copyName(p.name, playlists.data ?? []));
			await addToPlaylist(
				id,
				songs.map((t) => t.id),
			);
			return id;
		},
		onError: sayFailed("Could not duplicate the playlist"),
		onSuccess: async (id) => {
			await refresh();
			await goTo(id);
		},
	});
	const remove = useActionState(({ id }: { id: number; open: boolean }) => deletePlaylist(id), {
		removes: true,
		onFailed: sayFailed("Could not delete the playlist"),
		// Its open page leaves first, so what scrolls away is the playlist, not a nameless one.
		onDone: async (_, { id, open: wasOpen }) => {
			if (wasOpen) {
				await leavePage(() => navigate({ to: "/" }));
			}
			queryClient.removeQueries({ queryKey: ["playlist-tracks", id] });
			await refresh();
		},
	});

	const playEntry = (p: Playlist): HeaderMenuEntry => ({
		label: "Play",
		icon: <Play />,
		disabled: p.trackCount === 0,
		onSelect: () => void songsOf(p.id).then((songs) => player.play(songs, 0)),
	});
	const entriesWith = (p: Playlist, sharingEntries: HeaderMenuEntry[]): HeaderMenuEntry[] => [
		{ label: "Rename", icon: <PencilLine />, onSelect: () => onRename(p) },
		{
			label: "Duplicate",
			icon: <Copy />,
			disabled: duplicate.isPending,
			onSelect: () => duplicate.mutate(p),
		},
		{
			label: exportNameMenuLabel(p.exportName),
			icon: <FileOutput />,
			onSelect: () => {
				askPageEdit({ kind: "playlist", id: p.id }, "export-name");
				void goTo(p.id);
			},
		},
		"separator",
		streaming && {
			label: p.kept ? "Stop keeping songs on this device" : "Keep songs on this device",
			icon: <CloudDownload />,
			onSelect: () => setKept.mutate({ id: p.id, kept: !p.kept }),
		},
		...sharingEntries,
		...jellyfinRows({ kind: "playlist", id: p.id }),
		"separator",
		{
			label: "Delete…",
			icon: <Trash2 />,
			destructive: true,
			onSelect: () => setDeleting(p),
		},
	];

	return {
		playlists,
		openId,
		entries: (p: Playlist): HeaderMenuEntry[] => [
			playEntry(p),
			"separator",
			...entriesWith(p, sharing.entries(shareablePlaylist(p))),
		],
		/**
		 * For the playlist's own page: all but Play, which its header has, and Hide, which is about the
		 * list it is hidden from.
		 */
		pageEntries: (p: Playlist) => entriesWith(p, [sharing.scopeEntry(shareablePlaylist(p))]),
		rename: (p: Playlist, name: string) => rename.mutate({ id: p.id, name }),
		create: async (name: string, scope: Scope | undefined) => {
			const id = await createPlaylist(name, scope);
			await refresh();
			await goTo(id);
		},
		unhide: sharing.unhide,
		error: rename.error ?? duplicate.error ?? remove.error ?? sharing.error,
		dialogs: (
			<>
				{sharing.dialogs}
				{deleting && (
					<ConfirmDialog
						title={`Delete playlist “${deleting.name}”?`}
						confirmLabel="Delete playlist"
						destructive
						onCancel={() => setDeleting(null)}
						onConfirm={() => {
							const { id } = deleting;
							setDeleting(null);
							void remove.start({ id, open: openId === id });
						}}
					>
						The songs stay in your library.
					</ConfirmDialog>
				)}
			</>
		),
	};
}
