import { Answer } from "#/components/answer.tsx";
import { ErrorLine } from "#/components/page.tsx";
import { Song } from "#/components/song.tsx";
import { ConfirmButton } from "#/components/ui/confirm-button.tsx";
import { Fold, useFold } from "#/components/ui/fold.tsx";
import { useActionState } from "#/lib/action-state.ts";
import { applyFileRemovals, type FileRemoval } from "#/lib/api.ts";
import { countOf, timeAgo } from "#/lib/format.ts";
import { LIST_GROUP } from "#/lib/list-motion.ts";
import { PAGE_SIDES, PHONE_CONTROLS } from "#/lib/page-layout.ts";
import { TRASH } from "#/lib/platform.ts";
import { useKeepFileRemovals, useRefreshFileRemovals } from "#/lib/queries.ts";
import {
	goneText,
	keepConsequence,
	onThisDevice,
	type RemovalGroup,
	removalBy,
	removalDetail,
	removalGroups,
	removalsTitle,
	removeConsequence,
	removedBy,
	songTitle,
} from "#/lib/removals.ts";
import { cn } from "#/lib/utils.ts";

/** How many removed songs are listed before the rest becomes a count. */
const REMOVALS_SHOWN = 8;

function capitalised(text: string): string {
	return text.charAt(0).toUpperCase() + text.slice(1);
}

/**
 * What keeping and removing ask before they act, for one song of a group or for all of them. The
 * removal is not undone from here: the Remote Library has its copy only after the next sync, or
 * none at all, so it asks first.
 */
function questions(removals: readonly FileRemoval[]) {
	const [first] = removals;
	const what =
		removals.length > 1 || !first ? countOf(removals.length, "song") : `“${songTitle(first)}”`;
	const trashes = removals.some((removal) => removal.onThisDevice === "file");
	return {
		keep: { label: `Keep ${what} for everyone`, consequence: keepConsequence(removals) },
		remove: {
			label: trashes ? `Move ${what} to the ${TRASH}` : `Remove ${what} for everyone`,
			consequence: removeConsequence(removals),
		},
	};
}

/** Removals that wait for one reason: the songs, and the two answers for each and for all. */
function Group({ group }: { group: RemovalGroup }) {
	const { removals } = group;
	const keep = useKeepFileRemovals();
	const refreshRemovals = useRefreshFileRemovals();
	const remove = useActionState((audioFps: string[]) => applyFileRemovals(audioFps), {
		removes: true,
		onDone: refreshRemovals,
		onFailed: () => void refreshRemovals(),
	});
	const busy = keep.isPending || remove.pending;
	const keepSongs = (some: readonly FileRemoval[]) => keep.mutate(some.map((r) => r.audioFp));
	const removeSongs = (some: readonly FileRemoval[]) =>
		void remove.start(some.map((r) => r.audioFp));
	const fold = useFold(removals, { first: REMOVALS_SHOWN });
	const all = questions(removals);
	const several = removedBy(removals).kind === "several";
	// One device at about one time says so once, above the songs; otherwise each song does.
	const latest = Math.max(...removals.map((removal) => removal.at));
	const gone = keep.data?.gone ?? [];
	return (
		<div className={cn(PAGE_SIDES, PHONE_CONTROLS, "space-y-3 py-4")}>
			<div>
				<p className="font-medium text-sm">{removalsTitle(removals)}</p>
				<p className="text-muted-foreground text-xs">
					{!several && `${capitalised(timeAgo(latest))}. `}
					{group.text}
				</p>
			</div>
			<ul {...LIST_GROUP} className="space-y-1.5">
				{fold.items.map((removal) => {
					const one = questions([removal]);
					return (
						<li key={removal.audioFp} className="flex items-center gap-2 text-sm">
							<div className="min-w-0 flex-1">
								<Song song={removal}>
									<Song.Inline />
								</Song>
								<div className="truncate text-muted-foreground text-xs">
									{[
										onThisDevice(removal),
										removal.path,
										several && `${removalBy(removal)}, ${timeAgo(removal.at)}`,
										removalDetail(removal, timeAgo),
									]
										.filter(Boolean)
										.join(" · ")}
								</div>
							</div>
							<Answer label={`Keep or remove “${songTitle(removal)}”`}>
								<Answer.Keep
									hint="Keep"
									label={one.keep.label}
									ask={one.keep}
									disabled={busy}
									onPress={() => keepSongs([removal])}
								/>
								<Answer.Go
									hint="Remove"
									label={one.remove.label}
									ask={one.remove}
									disabled={busy}
									onPress={() => removeSongs([removal])}
								/>
							</Answer>
						</li>
					);
				})}
				{fold.hidden > 0 && (
					<li>
						<Fold.More fold={fold} />
					</li>
				)}
			</ul>
			{removals.length > 1 && (
				<div className="flex flex-wrap gap-2">
					<ConfirmButton
						size="sm"
						variant="outline"
						disabled={busy}
						confirmLabel={all.keep.label}
						consequence={all.keep.consequence}
						onConfirm={() => keepSongs(removals)}
					>
						Keep the songs
					</ConfirmButton>
					<ConfirmButton
						size="sm"
						variant="outline"
						destructive
						disabled={busy}
						confirmLabel={all.remove.label}
						consequence={all.remove.consequence}
						onConfirm={() => removeSongs(removals)}
					>
						Remove them
					</ConfirmButton>
				</div>
			)}
			{keep.isError && <ErrorLine>{String(keep.error)}</ErrorLine>}
			{remove.state.phase === "failed" && <ErrorLine>{String(remove.state.error)}</ErrorLine>}
			{gone.length > 0 && <ErrorLine>Not kept. {goneText(gone)}</ErrorLine>}
		</div>
	);
}

/**
 * Songs removed from the shared library whose removal waits for the user, by what it waits for.
 * Until they answer, the files stay where they are.
 */
export function HeldRemovals({ removals }: { removals: FileRemoval[] }) {
	return removalGroups(removals).map((group) => <Group key={group.why} group={group} />);
}
