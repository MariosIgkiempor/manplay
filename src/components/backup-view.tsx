import { FolderSync } from "lucide-react";
import { type ReactNode, useState } from "react";
import { FailureList } from "#/components/failure-list.tsx";
import type { HeaderAction } from "#/components/header-tools.tsx";
import { Loaded } from "#/components/loaded.tsx";
import { ErrorLine } from "#/components/page.tsx";
import { Progress } from "#/components/progress.tsx";
import { PullReview } from "#/components/pull-review.tsx";
import { DayBars, Readout, ReadoutFigure } from "#/components/readout.tsx";
import { RestoreProgress, TakeOverButton } from "#/components/restore.tsx";
import { FieldRow, Group } from "#/components/screen.tsx";
import { Standing } from "#/components/standing.tsx";
import { Timeline } from "#/components/timeline.tsx";
import { Button } from "#/components/ui/button.tsx";
import { ConfirmButton } from "#/components/ui/confirm-button.tsx";
import { Fact, Facts } from "#/components/ui/facts.tsx";
import { When } from "#/components/when.tsx";
import { useJobs } from "#/context/jobs-context.ts";
import type { BackupRun, BackupStatus, BackupView, SyncTarget } from "#/lib/api.ts";
import { backupDays, backupRunCounts, backupStanding } from "#/lib/backup-status.ts";
import { readFailure } from "#/lib/failures.ts";
import { countOf, formatBytes, shortAgo } from "#/lib/format.ts";
import { backupJobId } from "#/lib/jobs.ts";
import { useListMotion } from "#/lib/list-motion.ts";
import { PAGE_SIDES } from "#/lib/page-layout.ts";
import {
	HISTORY_LIMIT,
	useAllowBackupRemovals,
	useAllowBackupReplacing,
	useBackup,
	useBackupNow,
	useRestore,
	useRestoreContents,
	useSyncHistory,
	useSyncRescan,
	useTracks,
} from "#/lib/queries.ts";
import { useSwapMotion } from "#/lib/use-swap-motion.ts";
import { cn } from "#/lib/utils.ts";

/** Running a Backup now, and whether it can. */
function useRunBackup(targetId: number, status: BackupStatus | undefined) {
	const run = useBackupNow();
	// What it would copy is about to be replaced.
	const restoring = (useRestore().data?.restore ?? null) !== null;
	return {
		disabled: status === undefined || status.kind === "running" || run.isPending || restoring,
		start: () => run.mutate(targetId),
	};
}

/** A Backup's main action, for its page's header. */
export function useBackupNowAction(
	targetId: number,
	status: BackupStatus | undefined,
): HeaderAction {
	const { disabled, start } = useRunBackup(targetId, status);
	return { label: "Back up now", icon: <FolderSync />, disabled, onSelect: start };
}

export function BackupNowButton({
	targetId,
	status,
}: {
	targetId: number;
	status: BackupStatus | undefined;
}) {
	const { disabled, start } = useRunBackup(targetId, status);
	return (
		<Button size="sm" variant="outline" disabled={disabled} onClick={start}>
			<FolderSync /> Back up now
		</Button>
	);
}

/** Lets the songs that left the library leave the Backup too, after saying where they go. */
function AllowRemovalsButton({ targetId, count }: { targetId: number; count: number }) {
	const allow = useAllowBackupRemovals();
	const files = countOf(count, "file");
	return (
		<ConfirmButton
			size="sm"
			variant="outline"
			disabled={allow.isPending}
			confirmLabel={`Remove ${files} from the Backup`}
			consequence={
				<Facts label="The files move to .manplay/replaced in the Backup's folder and are deleted after 30 days.">
					<Fact tone="changed">Set aside for 30 days</Fact>
				</Facts>
			}
			onConfirm={() => allow.mutate(targetId)}
		>
			Remove them…
		</ConfirmButton>
	);
}

/** Lets the Backup replace files someone else put at your songs' paths, after saying where they go. */
function AllowReplacingButton({ targetId, count }: { targetId: number; count: number }) {
	const allow = useAllowBackupReplacing();
	const files = countOf(count, "file");
	return (
		<ConfirmButton
			size="sm"
			variant="outline"
			disabled={allow.isPending}
			confirmLabel={`Replace ${files} with your songs`}
			consequence={
				<Facts label="The files in the folder move to .manplay/replaced in the Backup's folder and are deleted after 30 days. Your songs are copied in their place.">
					<Fact tone="changed">Set aside for 30 days</Fact>
				</Facts>
			}
			onConfirm={() => allow.mutate(targetId)}
		>
			Replace them…
		</ConfirmButton>
	);
}

/** What the state asks for: a button that settles it. */
function Answer({
	targetId,
	status,
	canTakeOver,
	onSettings,
}: {
	targetId: number;
	status: BackupStatus;
	canTakeOver: boolean;
	onSettings: () => void;
}) {
	const { need } = backupStanding(status);
	return (
		<>
			{need === "letThrough" && status.kind === "held" && status.removals > 0 && (
				<AllowRemovalsButton targetId={targetId} count={status.removals} />
			)}
			{need === "letThrough" && status.kind === "held" && status.differing > 0 && (
				<AllowReplacingButton targetId={targetId} count={status.differing} />
			)}
			{canTakeOver && status.kind === "claimedByAnotherDevice" && (
				<TakeOverButton targetId={targetId} deviceName={status.deviceName} />
			)}
			{need === "anotherFolder" && (
				<Button size="sm" variant="outline" onClick={onSettings}>
					Choose another folder
				</Button>
			)}
			{need === "credentials" && (
				<Button size="sm" variant="outline" onClick={onSettings}>
					Enter the key
				</Button>
			)}
		</>
	);
}

/** How the Backup stands, with the run going now in place of the words once it copies something. */
function StateRow({
	targetId,
	status,
	canTakeOver,
	onSettings,
}: {
	targetId: number;
	status: BackupStatus;
	canTakeOver: boolean;
	onSettings: () => void;
}) {
	const standing = backupStanding(status);
	const job = useJobs().jobs.running.get(backupJobId(targetId));
	const detail =
		status.kind === "running" && job ? (
			<Progress of={job}>
				<Progress.Counts>{standing.detail}</Progress.Counts>
				<Progress.Bar className="max-w-xs" />
			</Progress>
		) : (
			standing.detail
		);
	return (
		<Standing of={{ ...standing, detail }} tour="backup-state">
			<Answer
				targetId={targetId}
				status={status}
				canTakeOver={canTakeOver}
				onSettings={onSettings}
			/>
		</Standing>
	);
}

function LastRunRow({ run }: { run: BackupRun | null }) {
	if (run === null) {
		return null;
	}
	const counts = backupRunCounts(run);
	return (
		<FieldRow
			label="Last run"
			description={counts.length > 0 ? <Timeline.Counts counts={counts} /> : "Nothing to do"}
			align="center"
		>
			<When at={run.finishedAt} />
		</FieldRow>
	);
}

function HeldRow({ view, librarySize }: { view: BackupView; librarySize: number | undefined }) {
	const held = view.songsHeld.toLocaleString();
	return (
		<FieldRow
			label="Songs held"
			description={view.bytesHeld > 0 ? `${formatBytes(view.bytesHeld)} used` : undefined}
			align="center"
		>
			<span className="text-sm tabular-nums">
				{librarySize === undefined ? held : `${held} of ${librarySize.toLocaleString()}`}
			</span>
		</FieldRow>
	);
}

/** Songs the Backup cannot hold, as this device only streams them. */
function StreamedRow({ count }: { count: number }) {
	if (count === 0) {
		return null;
	}
	return <FieldRow label={`${countOf(count, "streamed song")} not included`} />;
}

/** Files in the folder that are not this device's, and the way to bring the songs among them in. */
function ForeignRow({ run, onBringIn }: { run: BackupRun | null; onBringIn: () => void }) {
	if (run === null || run.foreign === 0) {
		return null;
	}
	const files = `${countOf(run.foreign, "other file")} in the folder`;
	return (
		<FieldRow label={files} align="center">
			{run.foreignSongs > 0 && (
				<Button size="sm" variant="outline" onClick={onBringIn}>
					Bring {countOf(run.foreignSongs, "song")} into your library…
				</Button>
			)}
		</FieldRow>
	);
}

/** Whether every song this device has a file of is in the Backup, as a figure. */
function CopiesFigure({ view, librarySize }: { view: BackupView; librarySize: number }) {
	const missing = Math.max(0, librarySize - view.streamedNotIncluded - view.songsHeld);
	if (missing === 0) {
		return <ReadoutFigure value="All" label="songs have a copy" tone="ok" />;
	}
	return (
		<ReadoutFigure
			value={missing.toLocaleString()}
			label={missing === 1 ? "song without a copy" : "songs without a copy"}
			tone={backupStanding(view.status).tone === "warning" ? "warn" : undefined}
		/>
	);
}

/**
 * The tab's figures: whether every song has a copy, how long since the last run, and what the
 * folder keeps for a restore. Those two are read from the folder, and left out when it cannot be.
 */
function BackupReadout({
	view,
	librarySize,
}: {
	view: BackupView;
	librarySize: number | undefined;
}) {
	const contents = useRestoreContents(view.targetId);
	const kept = contents.isError ? null : contents.data;
	return (
		<Readout label="The Backup in figures">
			{librarySize !== undefined && <CopiesFigure view={view} librarySize={librarySize} />}
			{view.lastRun === null ? (
				<ReadoutFigure value="–" label="not run yet" />
			) : (
				<ReadoutFigure value={shortAgo(view.lastRun.finishedAt)} label="since the last run" />
			)}
			{kept !== null && (
				<>
					<ReadoutFigure
						value={kept === undefined ? "–" : kept.copies.length.toLocaleString()}
						label="database copies"
					/>
					<ReadoutFigure
						value={kept === undefined ? "–" : kept.aside.length.toLocaleString()}
						label="replaced songs kept"
					/>
				</>
			)}
		</Readout>
	);
}

const dayName = (start: number) =>
	new Date(start * 1000).toLocaleDateString(undefined, {
		weekday: "short",
		day: "numeric",
		month: "short",
	});

/** A bar a day for the last 30 days: how many files the Backup's runs wrote. */
function BackupDayBars({ targetId }: { targetId: number }) {
	const runs = useSyncHistory().data;
	if (runs === undefined) {
		return null;
	}
	const days = backupDays(runs, targetId, { complete: runs.length < HISTORY_LIMIT });
	const failed = days.some((d) => d.failed);
	return (
		<DayBars
			title="Last 30 days"
			legend={failed ? "files changed each day · amber: some not copied" : "files changed each day"}
			days={days.map((d) => ({
				day: d.start,
				value: d.files,
				tone: d.failed ? "warn" : "ok",
				known: d.known,
				hint: d.known
					? `${dayName(d.start)}: ${countOf(d.files, "file")}${d.failed ? ", some not copied" : ""}`
					: `${dayName(d.start)}: no longer in the history`,
			}))}
		/>
	);
}

/** A Backup's first tab: how it stands, what it holds, and what it leaves to the user. */
export function BackupPanel({
	target,
	onSettings,
	children,
}: {
	target: SyncTarget;
	/** Goes to where the folder and its key are set. */
	onSettings: () => void;
	/** Under how it stands, e.g. its runs; not while something else takes the tab over. */
	children?: ReactNode;
}) {
	const backup = useBackup(target.id);
	const librarySize = useTracks().data?.length;
	const rescan = useSyncRescan();
	const backupNow = useBackupNow();
	const restore = useRestore().data;
	const [bringingIn, setBringingIn] = useState(false);
	const bringIn = () => {
		rescan.mutate([target.id]);
		setBringingIn(true);
	};
	const restoring = restore?.restore?.targetId === target.id ? restore : null;
	let stage = "standing";
	if (restoring) {
		stage = "restoring";
	} else if (bringingIn) {
		stage = "bringingIn";
	}
	const swap = useSwapMotion(stage, "folds-in");
	// A run's progress, or a line only some states have, moves what is under it.
	const moveRows = useListMotion();
	return (
		<div key={stage} className={cn("contents", swap)}>
			{restoring && <RestoreProgress view={restoring} />}
			{stage === "bringingIn" && (
				<section aria-label="Bring songs into your library">
					<PullReview
						targetId={target.id}
						onDone={() => {
							setBringingIn(false);
							backupNow.mutate(target.id);
						}}
					/>
				</section>
			)}
			{stage === "standing" && (
				<Loaded queries={[backup]} what="this Backup">
					{(view) =>
						view && (
							<div ref={moveRows}>
								<BackupReadout view={view} librarySize={librarySize} />
								<BackupDayBars targetId={target.id} />
								<Group title="Backup" titleHidden>
									<StateRow
										targetId={target.id}
										status={view.status}
										canTakeOver={view.canTakeOver}
										onSettings={onSettings}
									/>
									<HeldRow view={view} librarySize={librarySize} />
									<LastRunRow run={view.lastRun} />
									<StreamedRow count={view.streamedNotIncluded} />
									<ForeignRow run={view.lastRun} onBringIn={bringIn} />
								</Group>
								{view.lastRun && view.lastRun.failed > 0 && (
									<div
										className={cn(
											PAGE_SIDES,
											"border-hairline border-b py-4 [--diff-inset:1.25rem]",
										)}
									>
										<FailureList
											failures={view.lastRun.errors.map(readFailure)}
											total={view.lastRun.failed}
										/>
									</div>
								)}
								{backupNow.isError && (
									<ErrorLine className={cn(PAGE_SIDES, "border-hairline border-b py-3")}>
										{String(backupNow.error)}
									</ErrorLine>
								)}
								{children}
							</div>
						)
					}
				</Loaded>
			)}
		</div>
	);
}

/** What nobody can see about a Backup, wherever a place for one is chosen. */
export const NOT_ENCRYPTED = "Not encrypted: anyone who can open the folder can read it.";
