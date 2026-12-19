import { CircleCheck, Clock, FolderSync, TriangleAlert } from "lucide-react";
import { type ReactNode, useState } from "react";
import { FailureList } from "#/components/failure-list.tsx";
import { Loaded } from "#/components/loaded.tsx";
import { ErrorLine } from "#/components/page.tsx";
import { ProgressBar } from "#/components/progress-pill.tsx";
import { PullReview } from "#/components/pull-review.tsx";
import { DayBars, Readout, ReadoutFigure } from "#/components/readout.tsx";
import { RestoreProgress, TakeOverButton } from "#/components/restore.tsx";
import { FieldRow, Group } from "#/components/screen.tsx";
import { StatusIcon } from "#/components/status-icon.tsx";
import { Button } from "#/components/ui/button.tsx";
import { ConfirmButton } from "#/components/ui/confirm-button.tsx";
import { Fact, Facts, MoreInfo } from "#/components/ui/facts.tsx";
import { SpinningRecord } from "#/components/vinyl/states.tsx";
import { useJobs } from "#/context/jobs-context.ts";
import type { BackupRun, BackupStatus, BackupView, SyncTarget } from "#/lib/api.ts";
import { type BackupStanding, backupDays, backupStanding, runParts } from "#/lib/backup-status.ts";
import { formatBytes, shortAgo, timeAgo } from "#/lib/format.ts";
import { backupJobId } from "#/lib/jobs.ts";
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
import { tourTarget } from "#/lib/tutorial-script.ts";
import { cn } from "#/lib/utils.ts";

const songs = (n: number) => `${n.toLocaleString()} ${n === 1 ? "song" : "songs"}`;

const TONE_ICON: Record<BackupStanding["tone"], { icon: ReactNode; className: string }> = {
	busy: { icon: <SpinningRecord />, className: "text-muted-foreground" },
	ok: { icon: <CircleCheck />, className: "text-success" },
	waiting: { icon: <Clock />, className: "text-muted-foreground" },
	warning: { icon: <TriangleAlert />, className: "text-warning" },
};

/** How a Backup stands, as one small icon with the words on hover. */
export function BackupMark({ status }: { status: BackupStatus }) {
	const { tone, title, detail } = backupStanding(status);
	const { icon, className } = TONE_ICON[tone];
	return (
		<StatusIcon
			focusable={false}
			icon={icon}
			label={title}
			detail={detail}
			className={cn("[&_svg]:size-3.5", className)}
		/>
	);
}

export function BackupNowButton({
	targetId,
	status,
	size = "sm",
	variant = "outline",
}: {
	targetId: number;
	status: BackupStatus | undefined;
	size?: "sm" | "default";
	variant?: "outline" | "default";
}) {
	const run = useBackupNow();
	// What it would copy is about to be replaced.
	const restoring = (useRestore().data?.restore ?? null) !== null;
	return (
		<Button
			size={size}
			variant={variant}
			disabled={status === undefined || status.kind === "running" || run.isPending || restoring}
			onClick={() => run.mutate(targetId)}
		>
			<FolderSync /> Back up now
		</Button>
	);
}

/** Lets the songs that left the library leave the Backup too, after saying where they go. */
function AllowRemovalsButton({ targetId, count }: { targetId: number; count: number }) {
	const allow = useAllowBackupRemovals();
	const files = `${count.toLocaleString()} ${count === 1 ? "file" : "files"}`;
	return (
		<ConfirmButton
			size="sm"
			variant="outline"
			disabled={allow.isPending}
			confirmLabel={`Remove ${files} from the Backup`}
			consequence={
				<Facts label="The files move to .manplay/replaced in the Backup's folder and are deleted after 30 days.">
					<Fact tone="changed">Set aside for 30 days</Fact>
					<Fact tone="kept">Your library stays as it is</Fact>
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
	const files = `${count.toLocaleString()} ${count === 1 ? "file" : "files"}`;
	return (
		<ConfirmButton
			size="sm"
			variant="outline"
			disabled={allow.isPending}
			confirmLabel={`Replace ${files} with your songs`}
			consequence={
				<Facts label="The files in the folder move to .manplay/replaced in the Backup's folder and are deleted after 30 days. Your songs are copied in their place.">
					<Fact tone="changed">Set aside for 30 days</Fact>
					<Fact tone="kept">Your library stays as it is</Fact>
				</Facts>
			}
			onConfirm={() => allow.mutate(targetId)}
		>
			Replace them…
		</ConfirmButton>
	);
}

/** What the state asks for: a button that settles it, beside "Back up now". */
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
			<BackupNowButton targetId={targetId} status={status} />
		</>
	);
}

/** What the run going now is on, once it copies something; the state's own words until then. */
function useRunDetail(targetId: number, status: BackupStatus): ReactNode {
	const job = useJobs().jobs.running.get(backupJobId(targetId));
	if (status.kind === "running" && job) {
		return (
			<>
				<span className="tabular-nums">
					{job.done.toLocaleString()} of {job.total.toLocaleString()} done
				</span>
				<ProgressBar done={job.done} total={job.total} className="mt-1.5 w-full max-w-xs" />
			</>
		);
	}
	return backupStanding(status).detail;
}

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
	const { tone, title } = backupStanding(status);
	const { icon, className } = TONE_ICON[tone];
	const detail = useRunDetail(targetId, status);
	return (
		<FieldRow
			label={
				<span
					aria-live="polite"
					className="flex items-center gap-2 [&_svg]:size-4"
					{...tourTarget("backup-state")}
				>
					<span className={cn("flex shrink-0", className)}>{icon}</span>
					{title}
				</span>
			}
			description={detail}
			align="center"
		>
			<Answer
				targetId={targetId}
				status={status}
				canTakeOver={canTakeOver}
				onSettings={onSettings}
			/>
		</FieldRow>
	);
}

function LastRunRow({ run }: { run: BackupRun | null }) {
	if (run === null) {
		return null;
	}
	const parts = runParts(run);
	return (
		<FieldRow
			label="Last run"
			description={parts.length > 0 ? parts.join(", ") : "Nothing to do"}
			align="center"
		>
			<span className="text-muted-foreground text-sm">{timeAgo(run.finishedAt)}</span>
		</FieldRow>
	);
}

function HeldRow({ view, librarySize }: { view: BackupView; librarySize: number | undefined }) {
	const held = view.songsHeld.toLocaleString();
	return (
		<FieldRow
			label="Songs held"
			description={
				<>
					{view.bytesHeld > 0 ? `${formatBytes(view.bytesHeld)} used` : "Nothing copied yet"}{" "}
					<MoreInfo hint="Files the Backup replaced or removed, and a daily copy of your playlists, tags and cues, take some more. Both go after 30 days." />
				</>
			}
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
	return (
		<FieldRow
			label={`${songs(count)} not included`}
			description="Streamed from the Remote Library: this device has no file to copy."
		/>
	);
}

/** Files in the folder that are not this device's, and the way to bring the songs among them in. */
function ForeignRow({ run, onBringIn }: { run: BackupRun | null; onBringIn: () => void }) {
	if (run === null || run.foreign === 0) {
		return null;
	}
	const files = `${run.foreign.toLocaleString()} other ${run.foreign === 1 ? "file" : "files"} here`;
	return (
		<FieldRow
			label={files}
			description="Not put there by this device. The Backup leaves them alone."
			align="center"
		>
			{run.foreignSongs > 0 && (
				<Button size="sm" variant="outline" onClick={onBringIn}>
					Bring {songs(run.foreignSongs)} into your library…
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
				<ReadoutFigure
					value={shortAgo(view.lastRun.finishedAt)}
					label="since the last run"
					hint={`Last run ${timeAgo(view.lastRun.finishedAt)}`}
				/>
			)}
			{kept !== null && (
				<>
					<ReadoutFigure
						value={kept === undefined ? "–" : kept.copies.length.toLocaleString()}
						label="database copies"
						hint="A copy of your playlists, tags and cues a day, each kept for 30 days"
					/>
					<ReadoutFigure
						value={kept === undefined ? "–" : kept.aside.length.toLocaleString()}
						label="replaced songs kept"
						hint="Songs the Backup replaced or removed, kept in .manplay/replaced for 30 days"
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
			legend={
				failed
					? "files changed each day · amber: some not copied"
					: "files the Backup changed each day"
			}
			days={days.map((d) => ({
				day: d.start,
				value: d.files,
				tone: d.failed ? "warn" : "ok",
				known: d.known,
				hint: d.known
					? `${dayName(d.start)}: ${d.files.toLocaleString()} ${d.files === 1 ? "file" : "files"}${d.failed ? ", some not copied" : ""}`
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
	if (restore && restore.restore?.targetId === target.id) {
		return <RestoreProgress view={restore} />;
	}
	if (bringingIn) {
		return (
			<section aria-label="Bring songs into your library">
				<PullReview
					targetId={target.id}
					onDone={() => {
						setBringingIn(false);
						backupNow.mutate(target.id);
					}}
				/>
			</section>
		);
	}
	return (
		<Loaded queries={[backup]} what="this Backup">
			{(view) =>
				view && (
					<>
						<BackupReadout view={view} librarySize={librarySize} />
						<BackupDayBars targetId={target.id} />
						<Group title="Backup" description={<OneWayFacts />}>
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
								className={cn(PAGE_SIDES, "border-hairline border-b py-4 [--diff-inset:1.25rem]")}
							>
								<FailureList messages={view.lastRun.errors} total={view.lastRun.failed} />
							</div>
						)}
						{backupNow.isError && (
							<ErrorLine className={cn(PAGE_SIDES, "border-hairline border-b py-3")}>
								{String(backupNow.error)}
							</ErrorLine>
						)}
						{children}
					</>
				)
			}
		</Loaded>
	);
}

/** What a Backup is, wherever one is offered or shown. */
export function OneWayFacts() {
	return (
		<Facts label="A private copy of this device's songs, playlists and tags. Nothing in the folder changes your library, and no other device shares it. It is not encrypted: anyone who can open the folder can read it.">
			<Fact tone="kept">Only this device</Fact>
			<Fact tone="kept">Never changes your library</Fact>
			<Fact tone="warn">Not encrypted</Fact>
		</Facts>
	);
}
