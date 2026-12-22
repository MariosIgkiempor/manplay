import { useQueryClient } from "@tanstack/react-query";
import { ArchiveRestore, History, Music } from "lucide-react";
import { type ComponentProps, type ReactNode, useState } from "react";
import { Answer } from "#/components/answer.tsx";
import { ITEM_ICON } from "#/components/item-icon.tsx";
import { ListPlaceholder, Loaded } from "#/components/loaded.tsx";
import { EmptyState, ErrorLine, Page } from "#/components/page.tsx";
import { Song } from "#/components/song.tsx";
import { Timeline } from "#/components/timeline.tsx";
import { Button } from "#/components/ui/button.tsx";
import { ConfirmButton } from "#/components/ui/confirm-button.tsx";
import { Device, When } from "#/components/when.tsx";
import { useActionState } from "#/lib/action-state.ts";
import { type DeletedItem, type RemovedSong, restoreRemovedSongs } from "#/lib/api.ts";
import { songs } from "#/lib/library-changes.ts";
import { LIST_EDGE } from "#/lib/list-edge-motion.ts";
import { LIST_GROUP, useListMotion } from "#/lib/list-motion.ts";
import { listNames } from "#/lib/names.ts";
import { PAGE_SIDES, ROWS } from "#/lib/page-layout.ts";
import {
	refreshAfterFsChange,
	useRecentlyDeleted,
	useRemovedSongs,
	useRestoreDeleted,
} from "#/lib/queries.ts";
import {
	type Deletion,
	deletionsOf,
	deletionTitle,
	goneText,
	restorable,
	songTitle,
	timeLeft,
} from "#/lib/removals.ts";
import { type TourTarget, tourTarget } from "#/lib/tutorial-script.ts";
import { usePhoneLayout } from "#/lib/use-phone-layout.ts";
import { cn } from "#/lib/utils.ts";

function ItemDetail({ item }: { item: DeletedItem }) {
	return (
		<>
			<Device name={item.by} here={false} />, <When at={item.at} />
			{item.kind !== "smart_playlist" && ` · ${songs(item.songs)}`}
		</>
	);
}

/** One entry: what was deleted, by whom, and the button that brings it back. */
function Entry({
	icon,
	title,
	detail,
	action,
	children,
}: {
	icon: ReactNode;
	title: string;
	detail: ReactNode;
	action: ReactNode;
	children?: ReactNode;
}) {
	return (
		<div className={cn(PAGE_SIDES, "space-y-1 pointer-coarse:space-y-2 py-3")}>
			{/* On a phone the buttons go below the words when both do not fit. */}
			<div className="flex flex-wrap items-center gap-2">
				<span className="text-muted-foreground [&_svg]:size-4">{icon}</span>
				<div className="min-w-40 flex-1">
					<div className="truncate font-medium text-sm">{title}</div>
					<div className="truncate text-muted-foreground text-xs">{detail}</div>
				</div>
				<div className="ml-auto flex items-center gap-2">{action}</div>
			</div>
			{children}
		</div>
	);
}

/** The question Restore asks on a phone: what comes back ("It" or "They") on every device. */
function restoreQuestion(what: string, them: "It" | "They") {
	return {
		label: `Restore ${what} for everyone`,
		consequence: `${them} ${them === "It" ? "comes" : "come"} back on every device.`,
	};
}

/** Brings something back for everyone; on a phone it asks first, as Keep does. */
function RestoreButton({
	what,
	them,
	onRestore,
	confirmTour,
	...button
}: Omit<ComponentProps<typeof Button>, "onClick"> & {
	/** What comes back, as the question names it. */
	what: string;
	/** "It" or "They", as the answer's consequence names it. */
	them: "It" | "They";
	onRestore: () => void;
	/** The tutorial's name for the answer that brings it back, once it is asked. */
	confirmTour?: TourTarget;
}) {
	const phone = usePhoneLayout();
	const question = restoreQuestion(what, them);
	return phone ? (
		<ConfirmButton
			{...button}
			confirmLabel={question.label}
			consequence={question.consequence}
			confirmTour={confirmTour}
			onConfirm={onRestore}
		/>
	) : (
		<Button {...button} onClick={onRestore} />
	);
}

function ItemEntry({ item }: { item: DeletedItem }) {
	const restore = useRestoreDeleted();
	return (
		<Entry
			icon={ITEM_ICON[item.kind]}
			title={item.name}
			detail={<ItemDetail item={item} />}
			action={
				<RestoreButton
					size="xs"
					variant="outline"
					disabled={restore.isPending}
					what={`“${item.name}”`}
					them="It"
					onRestore={() => restore.mutate({ kind: item.kind, uid: item.uid })}
				>
					Restore
				</RestoreButton>
			}
		>
			{restore.isError && <ErrorLine>{String(restore.error)}</ErrorLine>}
		</Entry>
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

function left(song: RemovedSong): string {
	return song.keptUntil === null ? "the file is gone" : timeLeft(song.keptUntil);
}

function DeletionDetail({
	deletion: {
		songs: [first],
	},
	alone,
}: {
	deletion: Deletion;
	alone: boolean;
}) {
	if (!first) {
		return null;
	}
	return (
		<>
			{alone && first.artist !== "" && `${listNames(first.artist)} · `}
			<Device name={first.by} here={first.here} />, <When at={first.at} /> · {left(first)}
		</>
	);
}

/** Songs removed together, restored together or, opened, one at a time. */
function DeletionEntry({ deletion }: { deletion: Deletion }) {
	const { restore, gone } = useRestoreSongs();
	const phone = usePhoneLayout();
	const alone = deletion.songs.length === 1;
	const back = restorable(deletion);
	const restoreThese = (these: readonly RemovedSong[]) =>
		void restore.start(these.map((song) => song.audioFp));
	return (
		<Timeline.Expand>
			<Entry
				icon={<Music />}
				title={deletionTitle(deletion)}
				detail={<DeletionDetail deletion={deletion} alone={alone} />}
				action={
					<>
						{!alone && <Timeline.Toggle show="Show the songs" hide="Hide the songs" />}
						{back.length > 0 && (
							<RestoreButton
								size="xs"
								variant="outline"
								disabled={restore.pending}
								what={back.length === 1 ? "this song" : songs(back.length)}
								them={back.length === 1 ? "It" : "They"}
								onRestore={() => restoreThese(back)}
								confirmTour="restore-confirm"
								{...tourTarget("restore-everyone")}
							>
								Restore for everyone
							</RestoreButton>
						)}
					</>
				}
			>
				{!alone && (
					<Timeline.Opened>
						<ul {...LIST_GROUP} className="fold-in space-y-1 pointer-coarse:space-y-3 pl-6">
							{deletion.songs.map((song) => (
								<li key={song.audioFp} className="flex items-center gap-2 text-sm">
									<Song song={song}>
										<Song.Inline className="flex-1" />
									</Song>
									{song.keptUntil === null ? (
										<span className="text-muted-foreground text-xs">The file is gone</span>
									) : (
										<Answer.Button
											hint="Restore"
											label={`Restore “${songTitle(song)}” for everyone`}
											disabled={restore.pending}
											ask={phone ? restoreQuestion(`“${songTitle(song)}”`, "It") : undefined}
											onPress={() => restoreThese([song])}
										>
											<ArchiveRestore />
										</Answer.Button>
									)}
								</li>
							))}
						</ul>
					</Timeline.Opened>
				)}
				{restore.state.phase === "failed" && <ErrorLine>{String(restore.error)}</ErrorLine>}
				{gone.length > 0 && <ErrorLine>{goneText(gone)}</ErrorLine>}
			</Entry>
		</Timeline.Expand>
	);
}

/** Songs and items in one list, by when they were deleted. */
function newestFirst(removed: readonly RemovedSong[], items: readonly DeletedItem[]) {
	const entries = [
		...deletionsOf(removed).map((deletion) => ({
			at: deletion.songs[0]?.at ?? 0,
			entry: <DeletionEntry key={`songs/${deletion.id}`} deletion={deletion} />,
		})),
		...items.map((item) => ({
			at: item.at,
			entry: <ItemEntry key={`${item.kind}/${item.uid}`} item={item} />,
		})),
	];
	return entries.sort((a, b) => b.at - a.at).map(({ entry }) => entry);
}

/**
 * What someone deleted from the shared library in the last 90 days: tags, playlists, smart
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
							Songs stay here for 30 days, shared tags and playlists for 90.
						</EmptyState>
					) : (
						<div ref={moveEntries} {...LIST_EDGE} className={ROWS}>
							{newestFirst(removed, items)}
						</div>
					)
				}
			</Loaded>
		</Page>
	);
}
