import { ArrowDownToLine, FileAudio, ScrollText } from "lucide-react";
import { useState } from "react";
import { type EditFilter, EditHistory, EditHistoryFilters } from "#/components/edit-history.tsx";
import { HistoryList } from "#/components/history-list.tsx";
import { ChangeBatches, NoChanges } from "#/components/library-changes.tsx";
import { Loaded } from "#/components/loaded.tsx";
import { Segmented } from "#/components/view-toggle.tsx";
import { syncEntries } from "#/lib/history.ts";
import { useListMotion } from "#/lib/list-motion.ts";
import { PAGE_SIDES } from "#/lib/page-layout.ts";
import { type LibraryPlace, useLibraryChanges, useSyncHistory } from "#/lib/queries.ts";
import { cn } from "#/lib/utils.ts";

type View = "changes" | "edits" | "files";

/** What other devices changed, each sync with Undo. */
function Changes() {
	const changes = useLibraryChanges();
	const moveCards = useListMotion();
	return (
		<Loaded queries={[changes]} what="the changes">
			{(batches) => (
				<div ref={moveCards}>
					{batches.length > 0 ? <ChangeBatches batches={batches} /> : <NoChanges />}
				</div>
			)}
		</Loaded>
	);
}

/** Every run that moved song files, with the files each touched. */
function FileRuns({ targetId }: { targetId: number }) {
	const runs = useSyncHistory();
	return (
		<Loaded queries={[runs]} what="the syncs of song files">
			{(all) => (
				<HistoryList
					entries={syncEntries(all.filter((run) => run.targetId === targetId))}
					empty="No song files synced yet"
					titled={false}
				/>
			)}
		</Loaded>
	);
}

/**
 * What happened in the library, three ways: what came from other devices with Undo, every single
 * edit, and the song files each sync moved.
 */
export function RemoteHistory({ place }: { place: LibraryPlace | null }) {
	const [view, setView] = useState<View>("changes");
	const [filter, setFilter] = useState<EditFilter>({});
	const targetId = place?.kind === "target" ? place.target.id : null;
	return (
		<>
			<div
				className={cn(
					PAGE_SIDES,
					"flex flex-wrap items-center justify-between gap-2 border-hairline border-b py-2.5",
				)}
			>
				<Segmented
					value={view}
					onChange={setView}
					label="History of"
					// The labels fit a phone, and icons alone would not say which history is which.
					compact={false}
					items={[
						{ value: "changes", label: "From other devices", icon: <ArrowDownToLine /> },
						{ value: "edits", label: "Every edit", icon: <ScrollText /> },
						// In the library folder the songs are everyone's already: no files are synced.
						...(targetId === null
							? []
							: [{ value: "files" as const, label: "Song files", icon: <FileAudio /> }]),
					]}
				/>
				{view === "edits" && (
					<div className="flex items-center gap-2">
						<EditHistoryFilters
							value={filter}
							onChange={(next) => setFilter((was) => ({ ...was, ...next }))}
						/>
					</div>
				)}
			</div>
			{view === "changes" && <Changes />}
			{view === "edits" && <EditHistory filter={filter} />}
			{view === "files" && targetId !== null && <FileRuns targetId={targetId} />}
		</>
	);
}
