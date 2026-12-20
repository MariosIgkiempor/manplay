import { useQueryClient } from "@tanstack/react-query";
import { History, ListMusic, Music, Sparkles, Tag } from "lucide-react";
import { type ComponentProps, type ReactNode, useState } from "react";
import { ListPlaceholder, Loaded } from "#/components/loaded.tsx";
import { EmptyState, ErrorLine, Page } from "#/components/page.tsx";
import { Button } from "#/components/ui/button.tsx";
import { ConfirmButton } from "#/components/ui/confirm-button.tsx";
import { useActionState } from "#/lib/action-state.ts";
import {
	type DeletedItem,
	type ItemKind,
	type RemovedSong,
	restoreRemovedSongs,
} from "#/lib/api.ts";
import { timeAgo } from "#/lib/format.ts";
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
import { tourTarget } from "#/lib/tutorial-script.ts";
import { usePhoneLayout } from "#/lib/use-phone-layout.ts";
import { cn } from "#/lib/utils.ts";

const ICON: Record<ItemKind, ReactNode> = {
	tag: <Tag />,
	playlist: <ListMusic />,
	smart_playlist: <Sparkles />,
};

function itemDetail(item: DeletedItem): string {
	const when = `${item.by}, ${timeAgo(item.at)}`;
	return item.kind === "smart_playlist" ? when : `${when} · ${songs(item.songs)}`;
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
	detail: string;
	action: ReactNode;
	children?: ReactNode;
}) {
	return (
		<div className={cn(PAGE_SIDES, "space-y-1 py-3")}>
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

/** Brings something back for everyone; on a phone it asks first, as Keep does. */
function RestoreButton({
	what,
	them,
	onRestore,
	...button
}: Omit<ComponentProps<typeof Button>, "onClick"> & {
	/** What comes back, as the question names it. */
	what: string;
	/** "It" or "They", as the answer's consequence names it. */
	them: "It" | "They";
	onRestore: () => void;
}) {
	const phone = usePhoneLayout();
	return phone ? (
		<ConfirmButton
			{...button}
			confirmLabel={`Restore ${what} for everyone`}
			consequence={`${them} ${them === "It" ? "comes" : "come"} back on every device.`}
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
			icon={ICON[item.kind]}
			title={item.name}
			detail={itemDetail(item)}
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

function deletionDetail({ songs: [first] }: Deletion, alone: boolean): string {
	if (!first) {
		return "";
	}
	const who = `${first.here ? "This device" : first.by}, ${timeAgo(first.at)}`;
	return [alone && listNames(first.artist ?? ""), who, left(first)].filter(Boolean).join(" · ");
}

/** Songs removed together, restored together or, opened, one at a time. */
function DeletionEntry({ deletion }: { deletion: Deletion }) {
	const { restore, gone } = useRestoreSongs();
	const [open, setOpen] = useState(false);
	const alone = deletion.songs.length === 1;
	const back = restorable(deletion);
	const restoreThese = (these: readonly RemovedSong[]) =>
		void restore.start(these.map((song) => song.audioFp));
	return (
		<Entry
			icon={<Music />}
			title={deletionTitle(deletion)}
			detail={deletionDetail(deletion, alone)}
			action={
				<>
					{!alone && (
						<Button size="xs" variant="ghost" aria-expanded={open} onClick={() => setOpen(!open)}>
							{open ? "Hide the songs" : "Show the songs"}
						</Button>
					)}
					{back.length > 0 && (
						<RestoreButton
							size="xs"
							variant="outline"
							disabled={restore.pending}
							what={back.length === 1 ? "this song" : songs(back.length)}
							them={back.length === 1 ? "It" : "They"}
							onRestore={() => restoreThese(back)}
							{...tourTarget("restore-everyone")}
						>
							Restore for everyone
						</RestoreButton>
					)}
				</>
			}
		>
			{open && !alone && (
				<ul {...LIST_GROUP} className="fold-in space-y-1 pl-6">
					{deletion.songs.map((song) => (
						<li key={song.audioFp} className="flex items-center gap-2 text-sm">
							<div className="min-w-0 flex-1 truncate">
								{songTitle(song)}
								{song.artist && (
									<span className="text-muted-foreground"> · {listNames(song.artist)}</span>
								)}
							</div>
							{song.keptUntil === null ? (
								<span className="text-muted-foreground text-xs">The file is gone</span>
							) : (
								<RestoreButton
									size="xs"
									variant="ghost"
									disabled={restore.pending}
									aria-label={`Restore “${songTitle(song)}” for everyone`}
									what={`“${songTitle(song)}”`}
									them="It"
									onRestore={() => restoreThese([song])}
								>
									Restore
								</RestoreButton>
							)}
						</li>
					))}
				</ul>
			)}
			{restore.state.phase === "failed" && <ErrorLine>{String(restore.error)}</ErrorLine>}
			{gone.length > 0 && <ErrorLine>{goneText(gone)}</ErrorLine>}
		</Entry>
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
	// A phone's Sync tab says how many, and a line that comes in late would push the list down.
	const phone = usePhoneLayout();
	// Nothing in the header until the lists are read, and none when they are empty.
	const count = deletionsOf(reads[0].data ?? []).length + (reads[1].data?.length ?? 0);
	return (
		<Page
			title="Recently deleted"
			meta={
				!phone &&
				count > 0 && <span>{count === 1 ? "1 item" : `${count.toLocaleString()} items`}</span>
			}
		>
			<Loaded
				queries={reads}
				what="what was deleted"
				phonePlaceholder={<ListPlaceholder rows={5} />}
			>
				{(removed, items) =>
					removed.length + items.length === 0 ? (
						<EmptyState icon={<History />} title="Nothing deleted">
							Songs stay here for 30 days after they are deleted, shared tags and playlists for 90.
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
