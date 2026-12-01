import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type UndoEntry, useUndo } from "#/context/undo-context.ts";
import {
	addToPlaylist,
	createPlaylist,
	listPlaylists,
	playlistTracks,
	type Track,
} from "#/lib/api.ts";
import { undoAddToPlaylist } from "#/lib/undo-entries.ts";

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
 * The library's playlists, and adding `tracks` to one by name: an existing one, or a new one made
 * for them. Each add can be undone.
 */
export function useAddToPlaylist(tracks: readonly Track[]) {
	const queryClient = useQueryClient();
	const playlists = useQuery({ queryKey: ["playlists"], queryFn: listPlaylists });
	const { record } = useUndo();
	const ids = tracks.map((t) => t.id);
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
		onSettled: async () => {
			await queryClient.invalidateQueries({ queryKey: ["playlists"] });
			await queryClient.invalidateQueries({ queryKey: ["playlist-tracks"] });
		},
	});

	return {
		playlists: playlists.data ?? [],
		add: (name: string, isNew: boolean) => add.mutate({ name, isNew }),
	};
}
