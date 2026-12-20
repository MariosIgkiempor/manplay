import { useMutation, useQueryClient } from "@tanstack/react-query";
import { TagX, X } from "lucide-react";
import { ErrorLine } from "#/components/page.tsx";
import { SelectableTrackList, type useSongSort } from "#/components/selectable-track-list.tsx";
import { Button } from "#/components/ui/button.tsx";
import { useSayFailed, useUndo } from "#/context/undo-context.ts";
import type { Track } from "#/lib/api.ts";
import { PAGE_SIDES } from "#/lib/page-layout.ts";
import type { TagReach } from "#/lib/tag-tree.ts";
import { usePhoneLayout } from "#/lib/use-phone-layout.ts";
import { TAG_REFRESH, untagTracksUndoable } from "#/lib/use-tag-tracks.ts";
import { cn } from "#/lib/utils.ts";

/** The tag's songs, each of which can be taken out of the tag. */
export function TagSongList({
	name,
	reach,
	songs: tagged,
	sort,
}: {
	name: string;
	/** Whether the list shows the songs of the subtags too. */
	reach: TagReach;
	songs: readonly Track[];
	sort: ReturnType<typeof useSongSort>;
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
			<SelectableTrackList
				tracks={tagged}
				sort={sort.sort}
				onSortChange={sort.setSort}
				hideSortMenu
				menuExtra={(ts) => [
					{
						label: ts.length === 1 ? "Remove from tag" : `Remove ${ts.length} from tag`,
						icon: <TagX />,
						destructive: true,
						onSelect: () => untag.mutate(ts),
					},
				]}
				renderAction={(t) => (
					// Shown on hover or focus, so a long tag is not a column of "Remove".
					<Button
						variant="ghost"
						size="icon-sm"
						aria-label={`Remove ${t.title} from tag`}
						data-hint="Remove from tag"
						className="text-muted-foreground opacity-0 hover:text-destructive focus-visible:opacity-100 group-hover:opacity-100"
						onClick={(e) => {
							e.stopPropagation();
							untag.mutate([t]);
						}}
					>
						<X />
					</Button>
				)}
			/>
		</>
	);
}
