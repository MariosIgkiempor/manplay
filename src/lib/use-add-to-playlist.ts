import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type UndoEntry, useSayFailed, useUndo } from "#/context/undo-context.ts";
import {
	addToPlaylist,
	createPlaylist,
	listPlaylists,
	playlistsHolding,
	playlistTracks,
	removeFromPlaylist,
	type Track,
} from "#/lib/api.ts";
import { orderPlaylists, useStoredOrders } from "#/lib/sidebar-order.ts";
import { undoAddToPlaylist, undoRemoveFromPlaylist } from "#/lib/undo-entries.ts";

/** What adding songs to a playlist or taking them out changes on screen. */
const PLAYLIST_REFRESH = ["playlists", "playlist-tracks", "playlists-holding"] as const;

/** Takes the songs `ids` out of the playlist, and records how to put them back. */
export async function removeTracksFromPlaylist(
	playlist: { id: number; name: string },
	ids: readonly number[],
	record: (entry: UndoEntry) => void,
): Promise<void> {
	for (const id of ids) {
		await removeFromPlaylist(playlist.id, id);
	}
	const entry = undoRemoveFromPlaylist(playlist.id, playlist.name, ids);
	if (entry) {
		record(entry);
	}
}

/**
 * Adds the songs `ids` to the playlist (made for them when `created`), and records how to undo
 * it. Returns how many of them were not in it before.
 */
export async function addTracksToPlaylist(
	playlist: { id: number; name: string },
	ids: readonly number[],
	created: boolean,
	record: (entry: UndoEntry) => void,
): Promise<number> {
	const already = created
		? new Set<number>()
		: new Set((await playlistTracks(playlist.id)).map((t) => t.id));
	await addToPlaylist(playlist.id, [...ids]);
	const added = ids.filter((t) => !already.has(t));
	const entry = undoAddToPlaylist(playlist.id, playlist.name, added, created);
	if (entry) {
		record(entry);
	}
	return added.length;
}

/**
 * The library's playlists in the sidebar's order, which of them already hold every one of `tracks`, and adding `tracks`
 * to one by name (an existing one, or a new one made for them) or taking them out of one. Each
 * change can be undone. `onAdded` hears of songs put in.
 */
export function useAddToPlaylist(tracks: readonly Track[], onAdded?: () => void) {
	const queryClient = useQueryClient();
	const playlists = useQuery({ queryKey: ["playlists"], queryFn: listPlaylists });
	const { record } = useUndo();
	const orders = useStoredOrders();
	const ids = tracks.map((t) => t.id);
	const holding = useQuery({
		queryKey: ["playlists-holding", ids],
		queryFn: () => playlistsHolding(ids),
		enabled: ids.length > 0,
	});
	const refresh = async () => {
		for (const key of PLAYLIST_REFRESH) {
			await queryClient.invalidateQueries({ queryKey: [key] });
		}
	};
	const sayFailed = useSayFailed();
	const add = useMutation({
		mutationFn: async ({ name, isNew }: { name: string; isNew: boolean }) => {
			const existing = playlists.data?.find((p) => p.name.toLowerCase() === name.toLowerCase());
			const created = isNew && !existing;
			const id = created ? await createPlaylist(name) : existing?.id;
			if (id === undefined) {
				return;
			}
			await addTracksToPlaylist({ id, name: existing?.name ?? name }, ids, created, record);
		},
		onSuccess: () => onAdded?.(),
		onError: sayFailed("Could not add to the playlist"),
		onSettled: refresh,
	});
	const remove = useMutation({
		mutationFn: async (name: string) => {
			const playlist = playlists.data?.find((p) => p.name.toLowerCase() === name.toLowerCase());
			if (playlist) {
				await removeTracksFromPlaylist(playlist, ids, record);
			}
		},
		onError: sayFailed("Could not remove from the playlist"),
		onSettled: refresh,
	});

	return {
		playlists: orderPlaylists(orders, playlists.data ?? []),
		holding: new Set(holding.data ?? []),
		add: (name: string, isNew: boolean) => add.mutate({ name, isNew }),
		remove: (name: string) => remove.mutate(name),
	};
}
