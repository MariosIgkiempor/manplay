import { useNavigate } from "@tanstack/react-router";
import { EditHistory, EditHistoryFilters, useNoEdits } from "#/components/edit-history.tsx";
import { HistoryList } from "#/components/history-list.tsx";
import { ChangeBatches, NoChanges, WaitingForChoice } from "#/components/library-changes.tsx";
import { ListBar } from "#/components/list-bar.tsx";
import { EventsPlaceholder, Loaded } from "#/components/loaded.tsx";
import { Page } from "#/components/page.tsx";
import { Segmented } from "#/components/view-toggle.tsx";
import type { LibraryHome } from "#/lib/api.ts";
import { syncEntries } from "#/lib/history.ts";
import { historyViews, shownHistoryView } from "#/lib/history-views.ts";
import { useListMotion } from "#/lib/list-motion.ts";
import type { HistorySearch, HistoryView } from "#/lib/place-routes.ts";
import {
	useDevice,
	useFileRemovals,
	useLibraryChanges,
	useLibraryHome,
	useLibrarySyncStatus,
	useSyncHistory,
} from "#/lib/queries.ts";
import { useHeldCount } from "#/lib/use-remote-library.ts";
import { useSwapped } from "#/lib/use-swapped.ts";

const TITLE = "History";

const VIEW_LABEL: Record<HistoryView, string> = {
	edits: "All edits",
	changes: "Other devices",
	files: "Song files",
};

/**
 * What other devices changed, each sync with Undo, under what waits for a choice. Never outside a
 * library, where its reads do not start and so never end.
 */
function Changes() {
	const reads = [useLibraryChanges(), useLibrarySyncStatus(), useFileRemovals()] as const;
	// Settled choices and new syncs slide the cards and songs around them into their new places.
	const moveCards = useListMotion();
	return (
		<Loaded queries={reads} what="the changes" phonePlaceholder={<EventsPlaceholder />}>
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

function HistoryOf({
	view,
	search,
	home,
}: {
	view: HistoryView;
	search: HistorySearch;
	home: LibraryHome;
}) {
	switch (view) {
		case "edits":
			return <EditHistory filter={search} />;
		case "changes":
			return <Changes />;
		case "files":
			return home.kind === "target" && <FileRuns targetId={home.targetId} />;
	}
}

function HistoryIn({ home, search }: { home: LibraryHome; search: HistorySearch }) {
	const navigate = useNavigate({ from: "/history" });
	const { songs } = useDevice();
	const held = useHeldCount();
	const noEdits = useNoEdits();
	const views = historyViews(home, songs);
	const view = shownHistoryView(search.view, views);
	const swapped = useSwapped(view);

	const change = (next: HistorySearch) =>
		void navigate({
			search: (prev) => ({ ...prev, ...next }),
			// Another view or filter is only another look at the page.
			replace: true,
		});
	const tabs = views.length > 1 && (
		<Segmented
			label="History of"
			value={view}
			onChange={(next) => change({ view: next })}
			items={views.map((value) => ({
				value,
				label: VIEW_LABEL[value],
				count: value === "changes" ? held : undefined,
			}))}
		/>
	);
	return (
		<Page title={TITLE} tabs={tabs}>
			{view === "edits" && !noEdits && (
				<ListBar>
					<EditHistoryFilters value={search} onChange={change} />
				</ListBar>
			)}
			{/* Another history draws as it is, instead of sliding out of the last. */}
			<div key={view} className={swapped}>
				<HistoryOf view={view} search={search} home={home} />
			</div>
		</Page>
	);
}

/**
 * What happened in the library, up to three ways: every single edit, what came from other devices
 * with Undo and what waits for a choice, and the song files each sync moved.
 */
export function HistoryPage({ search }: { search: HistorySearch }) {
	const home = useLibraryHome();
	if (home.data === undefined) {
		return (
			<Page title={TITLE}>
				<Loaded queries={[home]} what="the history" phonePlaceholder={<EventsPlaceholder />}>
					{() => null}
				</Loaded>
			</Page>
		);
	}
	return <HistoryIn home={home.data} search={search} />;
}
