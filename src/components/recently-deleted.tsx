import { useQueryClient } from "@tanstack/react-query";
import { ArchiveRestore, History } from "lucide-react";
import { type ComponentProps, useState } from "react";
import { Answer } from "#/components/answer.tsx";
import { ListPlaceholder, Loaded } from "#/components/loaded.tsx";
import { EmptyState, ErrorLine, Page } from "#/components/page.tsx";
import { Timeline } from "#/components/timeline.tsx";
import { Button } from "#/components/ui/button.tsx";
import { ConfirmButton } from "#/components/ui/confirm-button.tsx";
import { RouteName, When } from "#/components/when.tsx";
import { useActionState } from "#/lib/action-state.ts";
import { type DeletedItem, type RemovedSong, restoreRemovedSongs } from "#/lib/api.ts";
import { songs } from "#/lib/library-changes.ts";
import { useListMotion } from "#/lib/list-motion.ts";
import {
	refreshAfterFsChange,
	useRecentlyDeleted,
	useRemovedSongs,
	useRestoreDeleted,
} from "#/lib/queries.ts";
import {
	type Deletion,
	deletedItemPlace,
	deletedItemRow,
	deletedNewestFirst,
	deletedSongRow,
	goneText,
	removersPlace,
	restorable,
	songTitle,
} from "#/lib/removals.ts";
import { groupByDay } from "#/lib/timeline.ts";
import { type TourTarget, tourTarget } from "#/lib/tutorial-script.ts";
import { usePhoneLayout } from "#/lib/use-phone-layout.ts";

/** As tall as a finger needs on a phone. */
const HEAD_ACTION = "max-sm:h-11 max-sm:px-3.5 max-sm:text-sm";

/** The question Restore asks on a phone. */
const restoreQuestion = (what: string) => ({ label: `Restore ${what} for everyone` });

/** Brings something back for everyone; on a phone it asks first, as Keep does. */
function RestoreButton({
	what,
	onRestore,
	confirmTour,
	...button
}: Omit<ComponentProps<typeof Button>, "onClick"> & {
	/** What comes back, as the question names it. */
	what: string;
	onRestore: () => void;
	/** The tutorial's name for the answer that brings it back, once it is asked. */
	confirmTour?: TourTarget;
}) {
	const phone = usePhoneLayout();
	return phone ? (
		<ConfirmButton
			{...button}
			confirmLabel={restoreQuestion(what).label}
			confirmTour={confirmTour}
			onConfirm={onRestore}
		/>
	) : (
		<Button {...button} onClick={onRestore} />
	);
}

function DeletedItemMoment({ item }: { item: DeletedItem }) {
	const restore = useRestoreDeleted();
	return (
		<Timeline.Moment>
			<Timeline.Head
				who={<RouteName route={{ kind: "at", place: deletedItemPlace(item) }} />}
				actions={
					<RestoreButton
						size="xs"
						variant="outline"
						className={HEAD_ACTION}
						disabled={restore.isPending}
						what={`“${item.name}”`}
						onRestore={() => restore.mutate({ kind: item.kind, uid: item.uid })}
					>
						Restore
					</RestoreButton>
				}
			>
				<When at={item.at} />
			</Timeline.Head>
			<Timeline.Rows rows={[deletedItemRow(item)]} />
			{restore.isError && <ErrorLine>{String(restore.error)}</ErrorLine>}
		</Timeline.Moment>
	);
}

/** Brings songs back on every device, and says which have no file left. */
function useRestoreSongs() {
	const queryClient = useQueryClient();
	const [gone, setGone] = useState<string[]>([]);
	const restore = useActionState((audioFps: string[]) => restoreRemovedSongs(audioFps), {
		onDone: (done) => {
			setGone(done.gone);
			return refreshAfterFsChange(queryClient);
		},
	});
	return { restore, gone };
}

/** Songs removed together, restored together or one at a time. */
function DeletedSongsMoment({ deletion }: { deletion: Deletion }) {
	const { restore, gone } = useRestoreSongs();
	const phone = usePhoneLayout();
	const alone = deletion.songs.length === 1;
	const back = restorable(deletion);
	const restoreThese = (these: readonly RemovedSong[]) =>
		void restore.start(these.map((song) => song.audioFp));
	const byKey = new Map(deletion.songs.map((song) => [song.audioFp, song]));
	return (
		<Timeline.Moment>
			<Timeline.Head
				who={<RouteName route={{ kind: "at", place: removersPlace(deletion.songs) }} />}
				actions={
					back.length > 0 && (
						<RestoreButton
							size="xs"
							variant="outline"
							className={HEAD_ACTION}
							disabled={restore.pending}
							what={back.length === 1 ? "this song" : songs(back.length)}
							onRestore={() => restoreThese(back)}
							confirmTour="restore-confirm"
							{...tourTarget("restore-everyone")}
						>
							Restore for everyone
						</RestoreButton>
					)
				}
			>
				<When at={deletion.songs[0]?.at ?? 0} />
				{!alone && <Timeline.Counts counts={[{ op: "remove", n: deletion.songs.length }]} />}
			</Timeline.Head>
			<Timeline.Rows rows={deletion.songs.map((song) => deletedSongRow(song))}>
				{(row) => {
					const song = byKey.get(row.key);
					return (
						<Timeline.Row
							key={row.key}
							row={row}
							aside={
								!alone &&
								song !== undefined &&
								song.keptUntil !== null && (
									<Answer.Button
										hint="Restore"
										label={`Restore “${songTitle(song)}” for everyone`}
										disabled={restore.pending}
										ask={phone ? restoreQuestion(`“${songTitle(song)}”`) : undefined}
										onPress={() => restoreThese([song])}
									>
										<ArchiveRestore />
									</Answer.Button>
								)
							}
						/>
					);
				}}
			</Timeline.Rows>
			{restore.state.phase === "failed" && <ErrorLine>{String(restore.error)}</ErrorLine>}
			{gone.length > 0 && <ErrorLine>{goneText(gone)}</ErrorLine>}
		</Timeline.Moment>
	);
}

/**
 * What someone deleted from the library in the last 90 days: tags, playlists, smart
 * playlists and songs. Restoring brings it back for everyone; a song's file is kept for 30 days.
 */
export function RecentlyDeleted() {
	const reads = [useRemovedSongs(), useRecentlyDeleted()] as const;
	const moveEntries = useListMotion();
	return (
		<Page title="Recently deleted">
			<Loaded
				queries={reads}
				what="what was deleted"
				phonePlaceholder={<ListPlaceholder rows={5} />}
			>
				{(removed, items) =>
					removed.length + items.length === 0 ? (
						<EmptyState icon={<History />} title="Nothing deleted">
							Songs are kept for 30 days, shared tags and playlists for 90.
						</EmptyState>
					) : (
						<div ref={moveEntries}>
							{groupByDay(deletedNewestFirst(removed, items), ({ at }) => at).map((day) => (
								<Timeline.Day key={day.key} label={day.label}>
									{day.items.map((deleted) =>
										deleted.kind === "songs" ? (
											<DeletedSongsMoment key={deleted.key} deletion={deleted.deletion} />
										) : (
											<DeletedItemMoment key={deleted.key} item={deleted.item} />
										),
									)}
								</Timeline.Day>
							))}
						</div>
					)
				}
			</Loaded>
		</Page>
	);
}
