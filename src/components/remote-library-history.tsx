import { useNavigate, useSearch } from "@tanstack/react-router";
import { ArrowDownToLine, FileAudio, ScrollText } from "lucide-react";
import { type EditFilter, EditHistory, EditHistoryFilters } from "#/components/edit-history.tsx";
import { HistoryList } from "#/components/history-list.tsx";
import { ChangeBatches, NoChanges } from "#/components/library-changes.tsx";
import { EventsPlaceholder, Loaded } from "#/components/loaded.tsx";
import { Page } from "#/components/page.tsx";
import { ButtonGroup } from "#/components/ui/button-group.tsx";
import { Segmented } from "#/components/view-toggle.tsx";
import { syncEntries } from "#/lib/history.ts";
import { useListMotion } from "#/lib/list-motion.ts";
import { PAGE_SIDES } from "#/lib/page-layout.ts";
import { type HistorySearch, type HistoryView, historySearchSchema } from "#/lib/place-routes.ts";
import { type LibraryPlace, useLibraryChanges, useSyncHistory } from "#/lib/queries.ts";
import { useSwapped } from "#/lib/use-swapped.ts";
import { cn } from "#/lib/utils.ts";

/** What other devices changed, each sync with Undo. */
function Changes() {
	const changes = useLibraryChanges();
	const moveCards = useListMotion();
	return (
		<Loaded queries={[changes]} what="the changes" phonePlaceholder={<EventsPlaceholder />}>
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
		<Loaded
			queries={[runs]}
			what="the syncs of song files"
			phonePlaceholder={<EventsPlaceholder />}
		>
			{(all) => (
				<HistoryList
					entries={syncEntries(all.filter((run) => run.targetId === targetId))}
					empty="No song files synced yet"
				/>
			)}
		</Loaded>
	);
}

function HistoryViews({
	view,
	onChange,
	hasFiles,
	ruled,
}: {
	view: HistoryView;
	onChange: (view: HistoryView) => void;
	hasFiles: boolean;
	ruled?: boolean;
}) {
	return (
		<Segmented
			value={view}
			onChange={onChange}
			label="History of"
			// The labels fit a phone, and icons alone would not say which history is which.
			compact={false}
			{...(ruled !== undefined && { ruled })}
			items={[
				{ value: "changes", label: "From other devices", icon: <ArrowDownToLine /> },
				{ value: "edits", label: "Every edit", icon: <ScrollText /> },
				// In the library folder the songs are everyone's already: no files are synced.
				...(hasFiles
					? [{ value: "files" as const, label: "Song files", icon: <FileAudio /> }]
					: []),
			]}
		/>
	);
}

function HistoryOf({
	view,
	filter,
	targetId,
}: {
	view: HistoryView;
	filter: EditFilter;
	targetId: number | null;
}) {
	if (view === "changes") {
		return <Changes />;
	}
	if (view === "edits") {
		return <EditHistory filter={filter} />;
	}
	return targetId === null ? null : <FileRuns targetId={targetId} />;
}

/** Which history shows and what narrows the edits, kept in the page's address. */
function useHistoryView() {
	const navigate = useNavigate();
	const search = useSearch({
		strict: false,
		select: (raw) => historySearchSchema.parse(raw),
		structuralSharing: true,
	});
	const filtered = search.device !== undefined || search.kind !== undefined;
	const view = search.view ?? (filtered ? "edits" : "changes");
	const change = (next: Partial<HistorySearch>) =>
		void navigate({
			to: ".",
			search: (prev: object) => ({ ...prev, ...next }),
			// Another view or filter is only another look at the page.
			replace: true,
		});
	return {
		view,
		setView: (next: HistoryView) => change({ view: next }),
		filter: search,
		filters: view === "edits" && <EditHistoryFilters value={search} onChange={change} />,
	};
}

/**
 * What happened in the library, three ways: what came from other devices with Undo, every single
 * edit, and the song files each sync moved.
 */
export function RemoteHistory({ place }: { place: LibraryPlace | null }) {
	const { view, setView, filter, filters } = useHistoryView();
	const targetId = place?.kind === "target" ? place.target.id : null;
	return (
		<>
			<div
				className={cn(
					PAGE_SIDES,
					"flex flex-wrap items-center justify-between gap-2 border-hairline border-b py-2.5",
				)}
			>
				<HistoryViews view={view} onChange={setView} hasFiles={targetId !== null} />
				{filters && <ButtonGroup label="Show edits of">{filters}</ButtonGroup>}
			</div>
			<div key={view} className={useSwapped(view)}>
				<HistoryOf view={view} filter={filter} targetId={targetId} />
			</div>
		</>
	);
}

/**
 * The same on a phone: the one History page, whichever of the app's links led to it. A phone
 * streams its songs, so no files are synced.
 */
export function PhoneHistory() {
	const { view, setView, filter, filters } = useHistoryView();
	return (
		<Page
			title="History"
			tabs={<HistoryViews view={view} onChange={setView} hasFiles={false} ruled={false} />}
		>
			{filters && (
				<div className={cn(PAGE_SIDES, "pt-4")}>
					<ButtonGroup label="Show edits of" className="flex w-full *:flex-1">
						{filters}
					</ButtonGroup>
				</div>
			)}
			{/* Another history draws as it is, instead of sliding out of the last. */}
			<div key={view} className={useSwapped(view)}>
				<HistoryOf view={view} filter={filter} targetId={null} />
			</div>
		</Page>
	);
}
