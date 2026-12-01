import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { SearchItem } from "#/components/search-submenu.tsx";
import { type UndoEntry, useUndo } from "#/context/undo-context.ts";
import { listTags, type Track, tagTracks } from "#/lib/api.ts";
import { flattenTagTree } from "#/lib/tag-tree.ts";
import { undoTagTracks } from "#/lib/undo-entries.ts";

/** What tagging songs changes on screen. */
export const TAG_REFRESH = ["tracks", "playlist-tracks", "tags", "playlists"] as const;

/**
 * Tags `tracks` with `name` (made when it is new), and records how to undo it. Returns how many
 * of them did not have it before.
 */
export async function tagTracksUndoable(
	name: string,
	tracks: readonly Track[],
	record: (entry: UndoEntry) => void,
): Promise<number> {
	const lower = name.toLowerCase();
	const missing = tracks
		.filter((t) => !t.tags.some((x) => x.toLowerCase() === lower))
		.map((t) => t.id);
	await tagTracks(
		name,
		tracks.map((t) => t.id),
	);
	const entry = undoTagTracks(name, missing);
	if (entry) {
		record(entry);
	}
	return missing.length;
}

/**
 * The library's tags, nested ones after their parent, each marked when every one of `tracks`
 * has it; and tagging `tracks` by name, making the tag when it is new. Each tagging can be undone.
 */
export function useTagTracks(tracks: readonly Track[]) {
	const queryClient = useQueryClient();
	const tags = useQuery({ queryKey: ["tags"], queryFn: listTags });
	const { record } = useUndo();
	const tag = useMutation({
		mutationFn: (name: string) => tagTracksUndoable(name, tracks, record),
		onSuccess: async () => {
			for (const key of TAG_REFRESH) {
				await queryClient.invalidateQueries({ queryKey: [key] });
			}
		},
	});
	const hasAll = (name: string) =>
		tracks.length > 0 &&
		tracks.every((t) => t.tags.some((x) => x.toLowerCase() === name.toLowerCase()));

	const items: SearchItem[] = flattenTagTree(tags.data ?? []).map(({ node, depth }) => ({
		name: node.name,
		label: node.label,
		depth,
		count: node.trackCount,
		checked: hasAll(node.name),
	}));
	return { tags: items, tag: (name: string) => tag.mutate(name) };
}
