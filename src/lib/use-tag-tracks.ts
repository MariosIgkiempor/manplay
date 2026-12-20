import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { SearchItem } from "#/components/search-submenu.tsx";
import { type UndoEntry, useSayFailed, useUndo } from "#/context/undo-context.ts";
import { listTags, type TakenOff, type Track, tagTracks, untagTrack } from "#/lib/api.ts";
import { orderTagLevel, useStoredOrders } from "#/lib/sidebar-order.ts";
import { flattenTagTree, tagWithin } from "#/lib/tag-tree.ts";
import { type RemovedTag, undoTagTracks, undoUntagTracks } from "#/lib/undo-entries.ts";

/** What tagging songs changes on screen. */
export const TAG_REFRESH = ["tracks", "playlist-tracks", "tags", "playlists"] as const;

/**
 * Tags `tracks` with `name` (made when it is new), and records how to undo it, putting back what
 * a one-of tag above it took off. Returns how many of them did not have it before, and the tags
 * taken off.
 */
export async function tagTracksUndoable(
	name: string,
	tracks: readonly Track[],
	record: (entry: UndoEntry) => void,
): Promise<{ added: number; takenOff: TakenOff[] }> {
	const lower = name.toLowerCase();
	const missing = tracks
		.filter((t) => !t.tags.some((x) => x.toLowerCase() === lower))
		.map((t) => t.id);
	const takenOff = await tagTracks(
		name,
		tracks.map((t) => t.id),
	);
	const entry = undoTagTracks(name, missing, takenOff);
	if (entry) {
		record(entry);
	}
	return { added: missing.length, takenOff };
}

/**
 * Takes the tag `name` off `tracks`, and records how to put it back. `withSubtags` also takes off
 * the tags below it, so a song leaves the tag's page, which lists those too.
 */
export async function untagTracksUndoable(
	name: string,
	tracks: readonly Track[],
	record: (entry: UndoEntry) => void,
	{ withSubtags }: { withSubtags: boolean },
): Promise<void> {
	const lower = name.toLowerCase();
	const removed: RemovedTag[] = tracks.flatMap((t) =>
		t.tags
			.filter((own) => (withSubtags ? tagWithin(own, name) : own.toLowerCase() === lower))
			.map((own) => ({ name: own, trackId: t.id })),
	);
	for (const { name: own, trackId } of removed) {
		await untagTrack(own, trackId);
	}
	const entry = undoUntagTracks(name, removed);
	if (entry) {
		record(entry);
	}
}

/**
 * The library's tags in the sidebar's order, nested ones after their parent, each marked when every one of `tracks`
 * has it; tagging `tracks` by name, making the tag when it is new, and taking a tag off them.
 * Each change can be undone.
 */
export function useTagTracks(tracks: readonly Track[]) {
	const queryClient = useQueryClient();
	const tags = useQuery({ queryKey: ["tags"], queryFn: listTags });
	const { record } = useUndo();
	const orders = useStoredOrders();
	const refresh = async () => {
		for (const key of TAG_REFRESH) {
			await queryClient.invalidateQueries({ queryKey: [key] });
		}
	};
	const sayFailed = useSayFailed();
	const tag = useMutation({
		mutationFn: (name: string) => tagTracksUndoable(name, tracks, record),
		onError: sayFailed("Could not tag"),
		onSuccess: refresh,
	});
	const untag = useMutation({
		mutationFn: (name: string) => untagTracksUndoable(name, tracks, record, { withSubtags: false }),
		onError: sayFailed("Could not take the tag off"),
		onSuccess: refresh,
	});
	const hasAll = (name: string) =>
		tracks.length > 0 &&
		tracks.every((t) => t.tags.some((x) => x.toLowerCase() === name.toLowerCase()));

	const items: SearchItem[] = flattenTagTree(tags.data ?? [], (nodes, parent) =>
		orderTagLevel(orders, nodes, parent),
	).map(({ node, depth }) => ({
		name: node.name,
		label: node.label,
		depth,
		count: node.trackCount,
		checked: hasAll(node.name),
	}));
	return {
		tags: items,
		tag: (name: string) => tag.mutate(name),
		untag: (name: string) => untag.mutate(name),
	};
}
