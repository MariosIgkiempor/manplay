import {
	CircleCheck,
	Clock,
	Pause,
	Play,
	RefreshCw,
	TriangleAlert,
	UserRoundPen,
} from "lucide-react";
import type { ReactNode } from "react";
import { ClashPanel } from "#/components/clashes.tsx";
import { WaitingForChoice } from "#/components/library-changes.tsx";
import { EmptyState } from "#/components/page.tsx";
import { ProgressBar } from "#/components/progress-pill.tsx";
import { Meter, Readout, ReadoutFigure } from "#/components/readout.tsx";
import { SyncPanel } from "#/components/sync-summary.tsx";
import { Button } from "#/components/ui/button.tsx";
import { SpinningRecord } from "#/components/vinyl/states.tsx";
import { useJobs } from "#/context/jobs-context.ts";
import { describeError } from "#/lib/errors.ts";
import { shortAgo } from "#/lib/format.ts";
import { baseName } from "#/lib/fs-path.ts";
import { syncJobId } from "#/lib/jobs.ts";
import { useListMotion } from "#/lib/list-motion.ts";
import { PAGE_SIDES } from "#/lib/page-layout.ts";
import {
	type LibraryPlace,
	useClashes,
	useDevice,
	useFileRemovals,
	useLibrarySyncStatus,
	useSetLibraryAuto,
	useTracks,
} from "#/lib/queries.ts";
import {
	lastSyncText,
	needsYouCount,
	type RemoteState,
	remoteStateText,
} from "#/lib/remote-library.ts";
import type { SyncDirection } from "#/lib/sync-choices.ts";
import { useRemoteFacts, useRemoteState } from "#/lib/use-remote-library.ts";
import { cn } from "#/lib/utils.ts";

const STATE_ICON: Record<RemoteState["kind"], { icon: ReactNode; className: string }> = {
	syncing: { icon: <SpinningRecord />, className: "text-primary" },
	needsYou: { icon: <UserRoundPen />, className: "text-warning" },
	paused: { icon: <Pause />, className: "text-muted-foreground" },
	error: { icon: <TriangleAlert />, className: "text-destructive" },
	reading: { icon: <Clock />, className: "text-muted-foreground" },
	onTheirOwn: { icon: <RefreshCw />, className: "text-muted-foreground" },
	inSync: { icon: <CircleCheck />, className: "text-success" },
};

/** What keeps it from syncing in plain words; how the last sync went otherwise. */
function stateDetail(state: RemoteState, lastSync: string): string {
	if (state.kind === "error") {
		const { title, detail } = describeError(state.message);
		return detail === null ? title : `${title}. ${detail}`;
	}
	return state.kind === "paused"
		? `${lastSync}. Nothing goes out or comes in until you resume or press Sync now.`
		: lastSync;
}

/** The song a running sync is on, under how far it is. */
function Moving({ targetId }: { targetId: number }) {
	const job = useJobs().jobs.running.get(syncJobId(targetId));
	return (
		job && (
			<div className="mt-2 space-y-1.5">
				<ProgressBar done={job.done} total={job.total} className="w-full" />
				<p className="truncate text-muted-foreground text-xs">
					{job.current ? baseName(job.current) : "Starting…"}
				</p>
			</div>
		)
	);
}

/** The first line of the page: how the library stands now. */
function StateLine({ targetId }: { targetId: number | null }) {
	const state = useRemoteState();
	const last = useLibrarySyncStatus().data?.last ?? null;
	const setAuto = useSetLibraryAuto();
	const { icon, className } = STATE_ICON[state.kind];
	return (
		<div className="flex items-start gap-3">
			<span className={cn("mt-0.5 [&_svg]:size-4", className)}>{icon}</span>
			<div className="min-w-0 flex-1" aria-live="polite">
				<p className="font-medium text-sm">{remoteStateText(state)}</p>
				<p className="text-muted-foreground text-xs">{stateDetail(state, lastSyncText(last))}</p>
				{state.kind === "syncing" && targetId !== null && <Moving targetId={targetId} />}
			</div>
			{state.kind === "paused" && (
				<Button
					size="sm"
					variant="outline"
					disabled={setAuto.isPending}
					onClick={() => setAuto.mutate(true)}
				>
					<Play /> Resume
				</Button>
			)}
		</div>
	);
}

/** The tab's figures: what needs the person, songs in sync, the last sync's traffic and age. */
function RemoteReadout({ place }: { place: LibraryPlace | null }) {
	const waiting = needsYouCount(useRemoteFacts());
	const last = useLibrarySyncStatus().data?.last ?? null;
	const library = useTracks().data?.length;
	const { songs } = useDevice();
	// A device that streams its songs has none of its own to be in sync.
	const target = place?.kind === "target" && songs === "folder" ? place.target : null;
	return (
		<Readout label="The Remote Library in figures">
			<ReadoutFigure
				value={waiting.toLocaleString()}
				label={waiting === 1 ? "needs you" : "need you"}
				tone={waiting > 0 ? "warn" : undefined}
			/>
			{target && library !== undefined && (
				<ReadoutFigure
					value={target.syncedTracks.toLocaleString()}
					of={`/${library.toLocaleString()}`}
					label="songs in sync"
					hint={`${target.syncedTracks.toLocaleString()} of ${library.toLocaleString()} songs are in the Remote Library`}
				>
					<Meter share={library > 0 ? target.syncedTracks / library : 1} />
				</ReadoutFigure>
			)}
			{last === null ? (
				<ReadoutFigure value="–" label="no sync since dubpl8 opened" />
			) : (
				<>
					<ReadoutFigure
						value={`${last.sent.toLocaleString()} / ${last.received.toLocaleString()}`}
						label="changes sent / received"
						hint="Changes the last sync sent and received"
					/>
					<ReadoutFigure
						value={shortAgo(last.at)}
						label={last.error === null ? "since the last sync" : "since a sync failed"}
						tone={last.error === null ? undefined : "bad"}
						hint={lastSyncText(last)}
					/>
				</>
			)}
		</Readout>
	);
}

/** States the readout says all of: what needs the person, and in sync. */
const SAID_BY_READOUT: ReadonlySet<RemoteState["kind"]> = new Set(["needsYou", "inSync"]);

/**
 * The first tab: how the library stands, then what waits for the user (deletions, removed songs,
 * clashes, and the song files of the last read). With `review` it is the review of every change,
 * ticked in that direction, instead.
 */
export function RemoteSync({
	place,
	review,
	onReviewDone,
}: {
	place: LibraryPlace | null;
	review: SyncDirection | undefined;
	onReviewDone: () => void;
}) {
	const { songs } = useDevice();
	const state = useRemoteState();
	const hold = useLibrarySyncStatus().data?.hold ?? null;
	const removals = useFileRemovals().data ?? [];
	const clashes = useClashes().data?.length ?? 0;
	// An answer given slides what is below it up.
	const moveCards = useListMotion();
	const targetId = place?.kind === "target" ? place.target.id : null;
	// A library kept in the library folder has no second copy of the songs to compare with, and a
	// device that streams them has none of its own.
	const reviewed = songs === "folder" ? targetId : null;
	if (review !== undefined && reviewed !== null) {
		return (
			<SyncPanel
				key={review}
				ids={[reviewed]}
				mode={review}
				scope="everything"
				variant="page"
				onClose={onReviewDone}
			/>
		);
	}
	const waiting = hold !== null || removals.length > 0 || clashes > 0;
	return (
		<>
			<RemoteReadout place={place} />
			{!SAID_BY_READOUT.has(state.kind) && (
				<div className={cn(PAGE_SIDES, "border-hairline border-b py-4")}>
					<StateLine targetId={targetId} />
				</div>
			)}
			<div ref={moveCards}>
				<WaitingForChoice hold={hold} removals={removals} />
				<ClashPanel />
				{reviewed === null && !waiting && (
					<EmptyState kind="done" title="Nothing needs you">
						Tags, playlists and cues travel on their own.
					</EmptyState>
				)}
			</div>
			{reviewed !== null && <SyncPanel ids={[reviewed]} variant="page" />}
		</>
	);
}
