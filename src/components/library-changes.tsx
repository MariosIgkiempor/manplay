import {
	ArrowDownToLine,
	AudioWaveform,
	Database,
	Drum,
	EyeOff,
	FileAudio,
	FolderInput,
	Image,
	ListMusic,
	Settings2,
	Sparkles,
	Tag,
} from "lucide-react";
import { type ReactNode, useState } from "react";
import { WellCard } from "#/components/frame.tsx";
import { LibraryHistoryList } from "#/components/library-history-list.tsx";
import { Loaded } from "#/components/loaded.tsx";
import { EmptyState, ErrorLine, Page, Section } from "#/components/page.tsx";
import { Button } from "#/components/ui/button.tsx";
import { ConfirmButton } from "#/components/ui/confirm-button.tsx";
import { Fact, Facts } from "#/components/ui/facts.tsx";
import { useActionState } from "#/lib/action-state.ts";
import {
	applyFileRemovals,
	type DeleteHold,
	type FileRemoval,
	type LibraryChange,
	type LibraryChangeBatch,
} from "#/lib/api.ts";
import { timeAgo } from "#/lib/format.ts";
import {
	changedBy,
	changeFacts,
	changeTitle,
	removalBy,
	removalsTitle,
	removedBy,
} from "#/lib/library-changes.ts";
import { LIST_GROUP, useListMotion } from "#/lib/list-motion.ts";
import { PAGE_SECTIONS } from "#/lib/page-layout.ts";
import { TRASH } from "#/lib/platform.ts";
import {
	useDecideDeletes,
	useFileRemovals,
	useLibraryChanges,
	useLibrarySyncStatus,
	useRefreshFileRemovals,
	useSettleFileRemovals,
	useUndoLibraryChanges,
} from "#/lib/queries.ts";
import { cn } from "#/lib/utils.ts";

const ICON: Record<LibraryChange["kind"], ReactNode> = {
	tag: <Tag />,
	playlist: <ListMusic />,
	smart_playlist: <Sparkles />,
	analysis: <AudioWaveform />,
	cues: <Drum />,
	tag_custom: <Database />,
	song_tags: <FileAudio />,
	covers: <Image />,
	songs_moved: <FolderInput />,
	songs_added: <ArrowDownToLine />,
	library_setting: <Settings2 />,
	ignored_paths: <EyeOff />,
};

/** How many changes of a sync are listed before the rest becomes a count. */
const CHANGES_SHOWN = 5;

function ChangeLine({ change }: { change: LibraryChange }) {
	const facts = changeFacts(change);
	return (
		<li className="flex items-baseline gap-2 text-sm">
			<span className="translate-y-0.5 text-muted-foreground [&_svg]:size-3.5">
				{ICON[change.kind]}
			</span>
			<span className="min-w-0 truncate">{changeTitle(change)}</span>
			{facts.length > 0 && (
				<span className="shrink-0 text-muted-foreground text-xs">{facts.join(" · ")}</span>
			)}
		</li>
	);
}

/** One sync's changes: who made them and when, what they did, and a way to take them back. */
function BatchRow({ batch }: { batch: LibraryChangeBatch }) {
	const undo = useUndoLibraryChanges();
	const [detailed, setDetailed] = useState(false);
	const shown = batch.changes.slice(0, CHANGES_SHOWN);
	const more = batch.changes.length - shown.length;
	const left = undo.data?.skipped ?? 0;
	return (
		<div className="space-y-2 px-4 py-3">
			<div className="flex items-center gap-2">
				<div className="min-w-0 flex-1 truncate text-sm">
					<span className="font-medium">{changedBy(batch.by)}</span>{" "}
					<span className="text-muted-foreground text-xs">{timeAgo(batch.at)}</span>
				</div>
				{batch.undone ? (
					<span className="text-muted-foreground text-xs">Undone</span>
				) : (
					<ConfirmButton
						size="xs"
						variant="outline"
						disabled={undo.isPending}
						confirmLabel="Undo for everyone"
						consequence="Puts back what these changes replaced, on every device. Later edits, renames and merges stay."
						onConfirm={() => undo.mutate(batch.id)}
					>
						Undo
					</ConfirmButton>
				)}
			</div>
			<ul className={cn("space-y-1", batch.undone && "opacity-50")}>
				{shown.map((change) => (
					<ChangeLine key={`${change.kind}/${change.name}`} change={change} />
				))}
				{more > 0 && (
					<li className="text-muted-foreground text-xs">and {more.toLocaleString()} more</li>
				)}
			</ul>
			<Button
				variant="ghost"
				size="xs"
				aria-expanded={detailed}
				onClick={() => setDetailed(!detailed)}
			>
				{detailed ? "Hide the edits" : "Show every edit"}
			</Button>
			{detailed && (
				<div className="fold-in">
					<LibraryHistoryList
						filter={{ batch: batch.id }}
						layout="sync"
						empty="These edits are no longer kept"
					/>
				</div>
			)}
			{left > 0 && (
				<p className="text-muted-foreground text-xs">
					{left === 1 ? "1 change was" : `${left.toLocaleString()} changes were`} left as they are.
				</p>
			)}
			{undo.isError && <ErrorLine>{String(undo.error)}</ErrorLine>}
		</div>
	);
}

/** Deletions a sync held back: what they are, and the two things that can be done about them. */
function HeldDeletions({ hold }: { hold: DeleteHold }) {
	const decide = useDecideDeletes();
	const rest = hold.count - hold.names.length;
	return (
		<WellCard wellClassName="space-y-3 px-4 py-4">
			<div>
				<p className="font-medium text-sm">
					{changedBy(hold.by)} deleted {hold.count.toLocaleString()} tags and playlists
				</p>
				<p className="text-muted-foreground text-xs">
					Held {timeAgo(hold.at)}. Nothing else arrives until you choose.
				</p>
			</div>
			<Facts label={`Would be deleted here: ${hold.names.join(", ")}`}>
				{hold.names.map((name) => (
					<Fact key={name} tone="lost">
						{name}
					</Fact>
				))}
				{rest > 0 && <Fact>and {rest.toLocaleString()} more</Fact>}
			</Facts>
			<div className="flex flex-wrap gap-2">
				<ConfirmButton
					variant="outline"
					disabled={decide.isPending}
					confirmLabel="Keep them for everyone"
					consequence="The deletions are taken back: every device gets these tags and playlists again, with their songs."
					onConfirm={() => decide.mutate("keep")}
				>
					Keep them
				</ConfirmButton>
				<ConfirmButton
					variant="outline"
					destructive
					disabled={decide.isPending}
					confirmLabel="Delete them here too"
					consequence="They go from this device as they did from the other. Recently deleted keeps them for 90 days."
					onConfirm={() => decide.mutate("apply")}
				>
					Delete them here
				</ConfirmButton>
			</div>
			{decide.isError && <ErrorLine>{String(decide.error)}</ErrorLine>}
		</WellCard>
	);
}

function capitalised(text: string): string {
	return text.charAt(0).toUpperCase() + text.slice(1);
}

/** A removed song as its question names it, so the card says which row it is about. */
function songName(removal: FileRemoval): string {
	return `“${removal.title || removal.path}”`;
}

/** How many removed songs are listed before the rest becomes a count. */
const REMOVALS_SHOWN = 8;

/**
 * Songs another device removed from the shared library that are still here. Nothing is deleted
 * until the user says so, song by song or all at once.
 */
function RemovedSongs({ removals }: { removals: FileRemoval[] }) {
	const settle = useSettleFileRemovals();
	const refreshRemovals = useRefreshFileRemovals();
	const remove = useActionState((audioFps: string[]) => applyFileRemovals(audioFps), {
		removes: true,
		onDone: refreshRemovals,
		onFailed: () => void refreshRemovals(),
	});
	const busy = settle.isPending || remove.pending;
	const all = removals.map((removal) => removal.audioFp);
	const shown = removals.slice(0, REMOVALS_SHOWN);
	const more = removals.length - shown.length;
	const by = removedBy(removals);
	// One device at about one time says so once, above the songs; otherwise each song does.
	const latest = Math.max(...removals.map((removal) => removal.at));
	return (
		<WellCard wellClassName="space-y-3 px-4 py-4">
			<div>
				<p className="font-medium text-sm">{removalsTitle(removals)}</p>
				<p className="text-muted-foreground text-xs">
					{by.kind !== "several" && `${capitalised(timeAgo(latest))}. `}
					Keep them, and every device has them again.
				</p>
			</div>
			<ul {...LIST_GROUP} className="space-y-1.5">
				{shown.map((removal) => (
					<li key={removal.audioFp} className="flex items-center gap-2 text-sm">
						<div className="min-w-0 flex-1">
							<div className="truncate">
								{removal.title || removal.path}
								{removal.artist && (
									<span className="text-muted-foreground"> · {removal.artist}</span>
								)}
							</div>
							<div className="truncate text-muted-foreground text-xs">
								{removal.streamed ? "Streamed, no file here · " : ""}
								{removal.path}
								{by.kind === "several" && ` · ${removalBy(removal)}, ${timeAgo(removal.at)}`}
							</div>
						</div>
						<ConfirmButton
							size="xs"
							variant="outline"
							disabled={busy}
							confirmLabel="Keep for everyone"
							consequence={
								removal.streamed
									? `Every device has ${songName(removal)} again, as long as the destination still has its file.`
									: `Every device has ${songName(removal)} again; one that no longer has the file gets it back.`
							}
							onConfirm={() => settle.mutate({ choice: "keep", audioFps: [removal.audioFp] })}
						>
							Keep
						</ConfirmButton>
						<ConfirmButton
							size="xs"
							variant="outline"
							destructive
							disabled={busy}
							confirmLabel={removal.streamed ? "Remove from the library" : `Move to ${TRASH}`}
							consequence={
								removal.streamed
									? `${capitalised(songName(removal))} leaves this library. There is no file here to move; a copy of the database is saved first.`
									: `The file of ${songName(removal)} goes to the ${TRASH} on this device.`
							}
							onConfirm={() => void remove.start([removal.audioFp])}
						>
							Remove
						</ConfirmButton>
					</li>
				))}
				{more > 0 && (
					<li className="text-muted-foreground text-xs">and {more.toLocaleString()} more</li>
				)}
			</ul>
			{removals.length > 1 && (
				<div className="flex flex-wrap gap-2">
					<ConfirmButton
						variant="outline"
						disabled={busy}
						confirmLabel={`Keep all ${removals.length.toLocaleString()} for everyone`}
						consequence="Every device has these songs again; one that no longer has the files gets them back."
						onConfirm={() => settle.mutate({ choice: "keep", audioFps: all })}
					>
						Keep all
					</ConfirmButton>
					<ConfirmButton
						variant="outline"
						destructive
						disabled={busy}
						confirmLabel={`Move all ${removals.length.toLocaleString()} to ${TRASH}`}
						consequence={
							removals.some((removal) => removal.streamed)
								? `Their files go to the ${TRASH} on this device. Songs that are only streamed leave the library; a copy of the database is saved first.`
								: `Their files go to the ${TRASH} on this device.`
						}
						onConfirm={() => void remove.start(all)}
					>
						Remove all here
					</ConfirmButton>
				</div>
			)}
			{settle.isError && <ErrorLine>{String(settle.error)}</ErrorLine>}
			{remove.state.phase === "failed" && <ErrorLine>{String(remove.state.error)}</ErrorLine>}
			{(settle.data?.noFile.length ?? 0) > 0 && (
				<ErrorLine>
					Not kept: the destination no longer has the file of {settle.data?.noFile.join(", ")}, so
					no device could play it. Remove it here, or put the file back on the destination first.
				</ErrorLine>
			)}
		</WellCard>
	);
}

/**
 * What other devices changed in the shared library in the last 30 days, one entry per sync, each
 * with Undo; and on top, what waits for a choice: deletions a sync held back because there were
 * many at once, and songs another device removed that are still here.
 */
export function LibraryChanges() {
	const reads = [useLibraryChanges(), useLibrarySyncStatus(), useFileRemovals()] as const;
	// Nothing in the header until the syncs are read, and none when there are none.
	const syncs = reads[0].data?.length ?? 0;
	// Settled choices and new syncs slide the cards and songs around them into their new places.
	const moveCards = useListMotion();
	return (
		<Page
			title="Changes"
			meta={syncs > 0 && <span>{syncs === 1 ? "1 sync" : `${syncs.toLocaleString()} syncs`}</span>}
		>
			<Loaded queries={reads} what="the changes">
				{(batches, status, removals) => {
					const hold = status.hold ?? null;
					const waiting = hold !== null || removals.length > 0;
					return (
						<div ref={moveCards} className={PAGE_SECTIONS}>
							{waiting && (
								<Section title="Waiting for your choice">
									{hold && <HeldDeletions hold={hold} />}
									{removals.length > 0 && <RemovedSongs removals={removals} />}
								</Section>
							)}
							{batches.length === 0 ? (
								!waiting && (
									<EmptyState icon={<ArrowDownToLine />} title="Nothing changed">
										What other devices change in the shared library shows here for 30 days.
									</EmptyState>
								)
							) : (
								<Section title="Last 30 days">
									<WellCard rows>
										{batches.map((batch) => (
											<BatchRow key={batch.id} batch={batch} />
										))}
									</WellCard>
								</Section>
							)}
						</div>
					);
				}}
			</Loaded>
		</Page>
	);
}
