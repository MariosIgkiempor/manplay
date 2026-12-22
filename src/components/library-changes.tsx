import {
	ArrowDownToLine,
	AudioWaveform,
	Database,
	Drum,
	EyeOff,
	FileAudio,
	Folder,
	FolderInput,
	Image,
	Settings2,
} from "lucide-react";
import type { ReactNode } from "react";
import { Change } from "#/components/change.tsx";
import { HeldRemovals } from "#/components/held-removals.tsx";
import { ITEM_ICON } from "#/components/item-icon.tsx";
import { EditBlocks, EditLog } from "#/components/library-history-list.tsx";
import { Loaded } from "#/components/loaded.tsx";
import { EmptyState, ErrorLine, Page } from "#/components/page.tsx";
import { Group } from "#/components/screen.tsx";
import { TagName } from "#/components/tag-icon.tsx";
import { Timeline } from "#/components/timeline.tsx";
import { ConfirmButton } from "#/components/ui/confirm-button.tsx";
import { Fact, Facts } from "#/components/ui/facts.tsx";
import { Fold, useFold } from "#/components/ui/fold.tsx";
import { Device, When } from "#/components/when.tsx";
import type { DeleteHold, FileRemoval, LibraryChange, LibraryChangeBatch } from "#/lib/api.ts";
import { changedBy, changeFacts, changeOp, changeTitle } from "#/lib/library-changes.ts";
import { useListMotion } from "#/lib/list-motion.ts";
import { PAGE_SIDES } from "#/lib/page-layout.ts";
import {
	useDecideDeletes,
	useEditHistory,
	useFileRemovals,
	useLibraryChanges,
	useLibrarySyncStatus,
	useUndoLibraryChanges,
} from "#/lib/queries.ts";
import { usePhoneLayout } from "#/lib/use-phone-layout.ts";
import { cn } from "#/lib/utils.ts";

const ICON: Record<LibraryChange["kind"], ReactNode> = {
	...ITEM_ICON,
	smart_folder: <Folder />,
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

/** How many changes of a sync are listed before "Show N more". */
const CHANGES_SHOWN = 5;

function ChangeLine({ change }: { change: LibraryChange }) {
	const facts = changeFacts(change);
	return (
		<li>
			<Change.Line op={changeOp(change)}>
				<span className="flex min-w-0 items-baseline gap-2">
					<span className="translate-y-0.5 text-muted-foreground [&_svg]:size-3.5">
						{ICON[change.kind]}
					</span>
					{change.kind === "tag" && change.name !== "" ? (
						<TagName name={change.name} section="history" />
					) : (
						<span className="min-w-0 truncate">{changeTitle(change)}</span>
					)}
					{facts.length > 0 && (
						<span className="shrink-0 text-muted-foreground text-xs">{facts.join(" · ")}</span>
					)}
				</span>
			</Change.Line>
		</li>
	);
}

/** Every edit one sync brought, by song and tag, as the History page shows them. */
function SyncEdits({ batch }: { batch: number }) {
	const history = useEditHistory({ batch });
	// One sync is one moment from one device, which the sync's own row already names.
	return (
		<div className="fold-in space-y-2">
			<EditLog history={history} empty="These edits are no longer kept">
				{(entries) => <EditBlocks entries={entries} />}
			</EditLog>
		</div>
	);
}

/** One sync's changes: who made them and when, what they did, and a way to take them back. */
function BatchRow({ batch }: { batch: LibraryChangeBatch }) {
	const undo = useUndoLibraryChanges();
	const changes = useFold(batch.changes, { first: CHANGES_SHOWN });
	const left = undo.data?.skipped ?? 0;
	return (
		<Timeline.Expand>
			<div className={cn(PAGE_SIDES, "space-y-2 pointer-coarse:space-y-3 py-3")}>
				<Timeline.Moment
					action={
						batch.undone ? (
							<span className="text-muted-foreground text-xs">Undone</span>
						) : (
							<ConfirmButton
								size="xs"
								variant="outline"
								disabled={undo.isPending}
								confirmLabel="Undo for everyone"
								consequence="Puts back what these changes replaced, on every device. Later edits and merges stay."
								onConfirm={() => undo.mutate(batch.id)}
							>
								Undo
							</ConfirmButton>
						)
					}
				>
					<Device name={changedBy(batch.by)} here={false} /> <When at={batch.at} />
				</Timeline.Moment>
				<ul className={cn("space-y-1", batch.undone && "opacity-50")}>
					{changes.items.map((change) => (
						<ChangeLine key={`${change.kind}/${change.name}`} change={change} />
					))}
					{changes.hidden > 0 && (
						<li>
							<Fold.More fold={changes} />
						</li>
					)}
				</ul>
				<Timeline.Toggle show="Show every edit" hide="Hide the edits" />
				<Timeline.Opened>
					<SyncEdits batch={batch.id} />
				</Timeline.Opened>
				{left > 0 && (
					<p className="text-muted-foreground text-xs">
						{left === 1 ? "1 change was" : `${left.toLocaleString()} changes were`} left as they
						are.
					</p>
				)}
				{undo.isError && <ErrorLine>{String(undo.error)}</ErrorLine>}
			</div>
		</Timeline.Expand>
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
					Held <When at={hold.at} />. Nothing else arrives until you choose.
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
		<Group title="Last 30 days" titleHidden={phone}>
			{batches.map((batch) => (
				<BatchRow key={batch.id} batch={batch} />
			))}
		</Group>
	);
}

export function NoChanges() {
	return <EmptyState icon={<ArrowDownToLine />} title="Nothing changed" />;
}

/**
 * What other devices changed in the shared library in the last 30 days, one entry per sync, each
 * with Undo; and on top, what waits for a choice: deletions a sync held back because there were
 * many at once, and removed songs that need an answer.
 */
export function LibraryChanges() {
	const reads = [useLibraryChanges(), useLibrarySyncStatus(), useFileRemovals()] as const;
	// Settled choices and new syncs slide the cards and songs around them into their new places.
	const moveCards = useListMotion();
	return (
		<Page title="Changes">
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
