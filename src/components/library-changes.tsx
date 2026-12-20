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
import { HeldRemovals } from "#/components/held-removals.tsx";
import { LibraryHistoryList } from "#/components/library-history-list.tsx";
import { Loaded } from "#/components/loaded.tsx";
import { EmptyState, ErrorLine, Page } from "#/components/page.tsx";
import { Group } from "#/components/screen.tsx";
import { Button } from "#/components/ui/button.tsx";
import { ConfirmButton } from "#/components/ui/confirm-button.tsx";
import { Fact, Facts } from "#/components/ui/facts.tsx";
import type { DeleteHold, FileRemoval, LibraryChange, LibraryChangeBatch } from "#/lib/api.ts";
import { timeAgo } from "#/lib/format.ts";
import { changedBy, changeFacts, changeTitle } from "#/lib/library-changes.ts";
import { useListMotion } from "#/lib/list-motion.ts";
import { PAGE_SIDES } from "#/lib/page-layout.ts";
import {
	useDecideDeletes,
	useFileRemovals,
	useLibraryChanges,
	useLibrarySyncStatus,
	useUndoLibraryChanges,
} from "#/lib/queries.ts";
import { usePhoneLayout } from "#/lib/use-phone-layout.ts";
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
		<div className={cn(PAGE_SIDES, "space-y-2 py-3")}>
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
		<div className={cn(PAGE_SIDES, "space-y-3 py-4")}>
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
					size="sm"
					className="max-sm:h-11 max-sm:text-sm"
					disabled={decide.isPending}
					confirmLabel="Keep them for everyone"
					consequence="The deletions are taken back: every device gets these tags and playlists again, with their songs."
					onConfirm={() => decide.mutate("keep")}
				>
					Keep them
				</ConfirmButton>
				<ConfirmButton
					variant="outline"
					size="sm"
					className="max-sm:h-11 max-sm:text-sm"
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
		</div>
	);
}

/** What waits for a choice: deletions held back for being many at once, and removed songs. */
export function WaitingForChoice({
	hold,
	removals,
	titleHidden = false,
}: {
	hold: DeleteHold | null;
	removals: FileRemoval[];
	/** Where the page's own title says it. */
	titleHidden?: boolean;
}) {
	return (
		(hold !== null || removals.length > 0) && (
			<Group title="Waiting for you" titleHidden={titleHidden}>
				{hold && <HeldDeletions hold={hold} />}
				<HeldRemovals removals={removals} />
			</Group>
		)
	);
}

/** What other devices changed, one entry per sync, newest first, each with Undo. */
export function ChangeBatches({ batches }: { batches: LibraryChangeBatch[] }) {
	// On a phone the tab above already says whose changes these are.
	const phone = usePhoneLayout();
	return (
		<Group
			title="Last 30 days"
			titleHidden={phone}
			description={phone ? undefined : "What other devices changed, with Undo"}
		>
			{batches.map((batch) => (
				<BatchRow key={batch.id} batch={batch} />
			))}
		</Group>
	);
}

export function NoChanges() {
	return (
		<EmptyState icon={<ArrowDownToLine />} title="Nothing changed">
			What other devices change in the shared library shows here for 30 days.
		</EmptyState>
	);
}

/**
 * What other devices changed in the shared library in the last 30 days, one entry per sync, each
 * with Undo; and on top, what waits for a choice: deletions a sync held back because there were
 * many at once, and removed songs that need an answer.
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
				{(batches, { hold }, removals) => {
					const waiting = hold !== null || removals.length > 0;
					return (
						<div ref={moveCards}>
							<WaitingForChoice hold={hold} removals={removals} />
							{batches.length > 0 ? <ChangeBatches batches={batches} /> : !waiting && <NoChanges />}
						</div>
					);
				}}
			</Loaded>
		</Page>
	);
}
