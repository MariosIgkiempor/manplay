import { ArrowDownToLine } from "lucide-react";
import { useState } from "react";
import { HeldDeletions, HeldRemovals } from "#/components/held-removals.tsx";
import { EditLog } from "#/components/library-history-list.tsx";
import { Loaded } from "#/components/loaded.tsx";
import { EmptyState, Page } from "#/components/page.tsx";
import { Group } from "#/components/screen.tsx";
import { Timeline } from "#/components/timeline.tsx";
import { Button } from "#/components/ui/button.tsx";
import { useUndoSync } from "#/components/undo-sync.tsx";
import { RouteName, When } from "#/components/when.tsx";
import type { DeleteHold, FileRemoval, LibraryChangeBatch } from "#/lib/api.ts";
import { batchMoment } from "#/lib/library-changes.ts";
import { editRows } from "#/lib/library-history.ts";
import { useListMotion } from "#/lib/list-motion.ts";
import {
	useEditHistory,
	useFileRemovals,
	useLibraryChanges,
	useLibrarySyncStatus,
} from "#/lib/queries.ts";
import { groupByDay } from "#/lib/timeline.ts";
import { useSwapped } from "#/lib/use-swapped.ts";
import { cn } from "#/lib/utils.ts";

/** Every edit one sync brought, in place of the summary of them, as the History page shows them. */
function SyncEdits({ batch }: { batch: number }) {
	const history = useEditHistory({ batch });
	return (
		<EditLog history={history} empty="These edits are no longer kept">
			{(entries) => <Timeline.Rows rows={editRows(entries)} />}
		</EditLog>
	);
}

/** One sync: whose changes, when, what they did in short or edit by edit, and a way back. */
function BatchMoment({ batch }: { batch: LibraryChangeBatch }) {
	const [everyEdit, setEveryEdit] = useState(false);
	const swapped = useSwapped(`${everyEdit}`);
	const undo = useUndoSync(batch);
	const moment = batchMoment(batch);
	return (
		<Timeline.Moment>
			<Timeline.Head
				who={<RouteName route={moment.route} />}
				actions={
					<>
						<Button
							variant="ghost"
							size="xs"
							className="text-muted-foreground max-sm:h-11 max-sm:text-sm"
							aria-pressed={everyEdit}
							onClick={() => setEveryEdit(!everyEdit)}
						>
							{everyEdit ? "Summary" : "Every edit"}
						</Button>
						{undo.action}
					</>
				}
			>
				<When at={moment.at} />
				<Timeline.Counts counts={moment.counts} />
			</Timeline.Head>
			<div key={`${everyEdit}`} className={cn(swapped, batch.undone && "opacity-60")}>
				{everyEdit ? <SyncEdits batch={batch.id} /> : <Timeline.Rows rows={moment.rows} />}
			</div>
			{undo.note}
		</Timeline.Moment>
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
			<Group title="Needs you" titleHidden={titleHidden}>
				{hold && <HeldDeletions hold={hold} />}
				<HeldRemovals removals={removals} />
			</Group>
		)
	);
}

/** What other devices changed, by day, a moment for each sync, each with Undo. */
export function ChangeBatches({ batches }: { batches: LibraryChangeBatch[] }) {
	return groupByDay(batches, (batch) => batch.at).map((day) => (
		<Timeline.Day key={day.key} label={day.label}>
			{day.items.map((batch) => (
				<BatchMoment key={batch.id} batch={batch} />
			))}
		</Timeline.Day>
	));
}

export function NoChanges() {
	return <EmptyState icon={<ArrowDownToLine />} title="Nothing changed" />;
}

/**
 * What other devices changed in the last 30 days, one entry per sync, each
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
