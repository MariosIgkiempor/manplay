import { Pencil } from "lucide-react";
import type { ReactNode } from "react";
import { Change, OpMark } from "#/components/change.tsx";
import { LoadMore } from "#/components/load-more.tsx";
import { EventsPlaceholder, Loaded } from "#/components/loaded.tsx";
import { EmptyState } from "#/components/page.tsx";
import { Timeline } from "#/components/timeline.tsx";
import { useUndoSync } from "#/components/undo-sync.tsx";
import { RouteName, When } from "#/components/when.tsx";
import type { EditHistoryEntry, LibraryChangeBatch } from "#/lib/api.ts";
import { type EditMoment, editMoments } from "#/lib/library-history.ts";
import type { ChangeRow } from "#/lib/moments.ts";
import type { useEditHistory } from "#/lib/queries.ts";
import { groupByDay } from "#/lib/timeline.ts";
import { cn } from "#/lib/utils.ts";

/** One moment of the history; `sync` is the sync that brought its edits in, where it can be undone. */
export function EditMomentView({
	moment,
	sync,
	children,
}: {
	moment: EditMoment;
	sync?: LibraryChangeBatch | undefined;
	/** Its rows, each about a subject of its own when left out. */
	children?: ReactNode;
}) {
	const undo = useUndoSync(sync);
	return (
		<Timeline.Moment>
			<Timeline.Head who={<RouteName route={moment.route} />} actions={undo.action}>
				<When at={moment.at} />
				<Timeline.Counts counts={moment.counts} />
			</Timeline.Head>
			<div className={cn(sync?.undone && "opacity-60")}>
				{children ?? <Timeline.Rows rows={moment.rows} />}
			</div>
			{undo.note}
		</Timeline.Moment>
	);
}

/** Moments under the day each was in. */
export function EditDays({
	moments,
	children,
}: {
	moments: readonly EditMoment[];
	children: (moment: EditMoment) => ReactNode;
}) {
	return groupByDay(moments, (moment) => moment.at).map((day) => (
		<Timeline.Day key={day.key} label={day.label}>
			{day.items.map(children)}
		</Timeline.Day>
	));
}

/** What changed about the one song a card is about: its name stands over the whole card already. */
function OwnRow({ row }: { row: ChangeRow }) {
	return (
		<li className="flex items-start gap-2.5 py-1">
			<OpMark op={row.op} className="leading-5" />
			<Change.Details details={row.details} className="flex-1" />
		</li>
	);
}

/** The edits to one song, for its card: only a row about something else, a playlist, is named. */
export function SongEdits({ entries }: { entries: readonly EditHistoryEntry[] }) {
	return (
		<EditDays moments={editMoments(entries)}>
			{(moment) => (
				<EditMomentView key={moment.key} moment={moment}>
					<Timeline.Rows rows={moment.rows}>
						{(row) =>
							row.subject.kind === "song" ? (
								<OwnRow key={row.key} row={row} />
							) : (
								<Timeline.Row key={row.key} row={row} />
							)
						}
					</Timeline.Rows>
				</EditMomentView>
			)}
		</EditDays>
	);
}

/** The edits `history` read, newest first, for `children` to show; more load as the list scrolls. */
export function EditLog({
	history,
	empty,
	filtered = false,
	children,
}: {
	history: ReturnType<typeof useEditHistory>;
	empty: string;
	/** The person narrowed the list, so an empty one is a search that found nothing. */
	filtered?: boolean;
	children: (entries: readonly EditHistoryEntry[]) => ReactNode;
}) {
	return (
		<Loaded queries={[history]} what="the history" placeholder={<EventsPlaceholder />}>
			{({ pages }) => {
				const entries = pages.flat();
				if (entries.length === 0) {
					return (
						<EmptyState kind={filtered ? "search" : "empty"} icon={<Pencil />} title={empty} />
					);
				}
				return (
					<>
						{children(entries)}
						<LoadMore
							more={history.hasNextPage && !history.isFetchingNextPage}
							onMore={() => void history.fetchNextPage()}
						/>
					</>
				);
			}}
		</Loaded>
	);
}
