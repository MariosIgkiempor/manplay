import { useMutation, useQueryClient } from "@tanstack/react-query";
import { History, X } from "lucide-react";
import { type ReactNode, useState } from "react";
import { ListBar } from "#/components/list-bar.tsx";
import { EmptyState } from "#/components/page.tsx";
import { RunFiles, type RunFilesRead, RunItems } from "#/components/run-files.tsx";
import { Timeline } from "#/components/timeline.tsx";
import { Button } from "#/components/ui/button.tsx";
import { Fold, useFold } from "#/components/ui/fold.tsx";
import { RouteName, When } from "#/components/when.tsx";
import { dismissActivity, dismissSyncRuns } from "#/lib/api.ts";
import { countOf, duration, timeOfDay } from "#/lib/format.ts";
import {
	gatherIdle,
	type HistoryEntry,
	type RunCounts,
	runCounts,
	runDirection,
} from "#/lib/history.ts";
import { useListMotion } from "#/lib/list-motion.ts";
import type { Place, Route } from "#/lib/moments.ts";
import { PAGE_SIDES } from "#/lib/page-layout.ts";
import { useDeviceName, useSyncRunsFiles } from "#/lib/queries.ts";
import { useScreenState } from "#/lib/screen-memory.ts";
import { groupByDay } from "#/lib/timeline.ts";
import { cn } from "#/lib/utils.ts";

/** Runs shown at first, and by each press: a page of runs is also what is read of their files. */
const RUNS_SHOWN = { first: 20, page: 20 };

function took({ startedAt, finishedAt }: HistoryEntry): string | undefined {
	const seconds = finishedAt - startedAt;
	return seconds > 0 ? `took ${duration(seconds)}` : undefined;
}

/** Fewer files than this are found by looking. */
const SEARCHED_FROM = 10;

/** A run with what is known of its files. */
interface Run {
	entry: HistoryEntry;
	read: RunFilesRead;
	did: RunCounts;
}

function useHere(): Place {
	const name = useDeviceName().name.data;
	return name === undefined
		? { kind: "here" }
		: { kind: "devices", devices: [{ name, here: true }] };
}

function runRoute({ entry, read }: Run, here: Place): Route {
	return {
		kind: "between",
		from: here,
		to: entry.place,
		direction: runDirection(entry, read.data ?? []),
	};
}

/**
 * What a run did, a count for each op. What was sent, moved or merged is one number until the
 * run's files say which was which, and what was left alone counts once the run is opened.
 */
function Did({ did: { counts, touched, idle }, open }: { did: RunCounts; open: boolean }) {
	if (idle) {
		return <span className="text-muted-foreground text-xs">No changes recorded</span>;
	}
	return (
		<>
			{touched > 0 && (
				<span className="text-muted-foreground text-xs tabular-nums">
					{countOf(touched, "file")}
				</span>
			)}
			<Timeline.Counts counts={open ? counts : counts.filter(({ op }) => op !== "skip")} />
		</>
	);
}

function RunMoment({ run, here, onDismiss }: { run: Run; here: Place; onDismiss: () => void }) {
	const [open, setOpen] = useState(false);
	const { entry, read, did } = run;
	const [query, setQuery] = useScreenState(`run-${entry.key}-search`, "");
	return (
		<Timeline.Moment className="group/run">
			<Timeline.Head
				who={<RouteName route={runRoute(run, here)} />}
				press={{ open, onToggle: () => setOpen(!open) }}
				actions={
					<>
						<Button
							variant="ghost"
							size="icon-xs"
							aria-label="Dismiss"
							data-hint="Dismiss"
							className="text-muted-foreground opacity-0 transition-opacity focus-visible:opacity-100 group-hover/run:opacity-100 pointer-coarse:opacity-100"
							onClick={onDismiss}
						>
							<X />
						</Button>
					</>
				}
			>
				<When at={entry.finishedAt} more={took(entry)} />
				<Did did={did} open={open} />
				{entry.about !== null && (
					<span className="min-w-0 truncate text-muted-foreground text-xs">{entry.about}</span>
				)}
			</Timeline.Head>
			{open && (
				<div className="fold-in space-y-2 pt-1.5 @lg/moment:pl-0">
					{entry.content.kind === "files" ? (
						<>
							{(read.data?.length ?? 0) > SEARCHED_FROM && (
								<ListBar pinned={false} className="px-0 sm:px-0">
									<ListBar.Search value={query} onChange={setQuery} placeholder="Find a file" />
								</ListBar>
							)}
							<RunFiles entry={entry} read={read} query={query} />
						</>
					) : (
						<RunItems entry={entry} rows={entry.content.rows} />
					)}
				</div>
			)}
		</Timeline.Moment>
	);
}

/** Runs in a row that did nothing, as one line that opens to each of them. */
function IdleMoment({
	entries,
	children,
}: {
	entries: readonly HistoryEntry[];
	children: ReactNode;
}) {
	const [open, setOpen] = useState(false);
	const last = entries[0]?.finishedAt ?? 0;
	const first = entries.at(-1)?.finishedAt ?? last;
	return (
		<>
			<Timeline.Moment>
				<Timeline.Head
					who={
						<span className="text-muted-foreground">
							{countOf(entries.length, "run")}, no changes recorded
						</span>
					}
					press={{ open, onToggle: () => setOpen(!open) }}
				>
					<span className="text-muted-foreground text-xs tabular-nums">
						{timeOfDay(first)} to {timeOfDay(last)}
					</span>
				</Timeline.Head>
			</Timeline.Moment>
			{open && children}
		</>
	);
}

function useDismiss() {
	const queryClient = useQueryClient();
	return useMutation({
		mutationFn: ({ scope, id }: HistoryEntry) =>
			scope === "sync" ? dismissSyncRuns([id]) : dismissActivity([id]),
		onSuccess: async () => {
			await queryClient.invalidateQueries({ queryKey: ["sync-history"] });
			await queryClient.invalidateQueries({ queryKey: ["activity"] });
		},
	});
}

/** What each of `entries` did, from its files where it has some: read only for the runs given. */
function useRuns(entries: readonly HistoryEntry[]): ReadonlyMap<string, Run> {
	const synced = entries.filter(({ content }) => content.kind === "files");
	const reads = useSyncRunsFiles(synced);
	const now = Date.now() / 1000;
	return new Map(
		entries.map((entry) => {
			const read = reads[synced.indexOf(entry)] ?? NO_FILES;
			return [entry.key, { entry, read, did: runCounts(entry, read.data, now) }];
		}),
	);
}

const NO_FILES: RunFilesRead = { data: undefined, isError: false, refetch: () => undefined };

/** Past runs under their day, newest first: pressed, each says what it did to every file. */
export function HistoryList({
	entries,
	empty,
}: {
	entries: readonly HistoryEntry[];
	empty: string;
}) {
	const fold = useFold(entries, RUNS_SHOWN);
	const runs = useRuns(fold.items);
	const here = useHere();
	const dismiss = useDismiss();
	const moveRuns = useListMotion();
	if (entries.length === 0) {
		return <EmptyState icon={<History />} title={empty} />;
	}
	const isIdle = ({ key }: HistoryEntry) => runs.get(key)?.did.idle ?? false;
	const moment = (entry: HistoryEntry) => {
		const run = runs.get(entry.key);
		return (
			run && (
				<RunMoment key={entry.key} run={run} here={here} onDismiss={() => dismiss.mutate(entry)} />
			)
		);
	};
	return (
		<div ref={moveRuns}>
			{groupByDay(fold.items, (entry) => entry.finishedAt).map((day) => (
				<Timeline.Day key={day.key} label={day.label}>
					{gatherIdle(day.items, isIdle).map((group) =>
						group.kind === "run" ? (
							moment(group.entry)
						) : (
							<IdleMoment key={`idle/${group.entries.at(-1)?.key}`} entries={group.entries}>
								{group.entries.map(moment)}
							</IdleMoment>
						),
					)}
				</Timeline.Day>
			))}
			{(fold.hidden > 0 || fold.opened) && (
				<div className={cn(PAGE_SIDES, "py-1")}>
					<Fold.More fold={fold} word="older" />
					<Fold.Less fold={fold} />
				</div>
			)}
		</div>
	);
}
