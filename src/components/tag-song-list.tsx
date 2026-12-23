import { useMutation, useQueryClient } from "@tanstack/react-query";
import { TagX } from "lucide-react";
import type { ReactNode } from "react";
import { LibrarySongs } from "#/components/library-songs.tsx";
import { ErrorLine } from "#/components/page.tsx";
import { SongList } from "#/components/song-list.tsx";
import { useSayFailed, useUndo } from "#/context/undo-context.ts";
import type { Track } from "#/lib/api.ts";
import { PAGE_SIDES } from "#/lib/page-layout.ts";
import type { TagReach } from "#/lib/tag-tree.ts";
import { usePhoneLayout } from "#/lib/use-phone-layout.ts";
import { TAG_REFRESH, untagTracksUndoable } from "#/lib/use-tag-tracks.ts";
import { cn } from "#/lib/utils.ts";

/** The tag's songs, in the order given, each of which can be taken out of the tag. */
export function TagSongList({
	name,
	reach,
	songs,
	empty,
}: {
	name: string;
	/** Whether the list shows the songs of the subtags too. */
	reach: TagReach;
	songs: readonly Track[];
	/** Shown when no song has the tag. */
	empty?: ReactNode;
}) {
	const queryClient = useQueryClient();
	const { record } = useUndo();
	// When the page lists the songs of the subtags too, those come off with it.
	const sayFailed = useSayFailed();
	const phone = usePhoneLayout();
	const untag = useMutation({
		mutationFn: (songsToRemove: readonly Track[]) =>
			untagTracksUndoable(name, songsToRemove, record, {
				withSubtags: reach === "withSubtags",
			}),
		onError: sayFailed("Could not take the tag off"),
		onSettled: async () => {
			for (const key of TAG_REFRESH) {
				await queryClient.invalidateQueries({ queryKey: [key] });
			}
		},
	});
	return (
		<>
			{untag.isError && !phone && (
				<ErrorLine className={cn(PAGE_SIDES, "py-3")}>{String(untag.error)}</ErrorLine>
			)}
			<LibrarySongs songs={songs} empty={empty}>
				<SongList.Remove from="tag" icon={<TagX />} onRemove={(some) => untag.mutate(some)} />
				<SongList.Rows />
			</LibrarySongs>
		</>
	);
}
