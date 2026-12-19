import {
	Archive,
	CircleCheck,
	Clock,
	FileQuestion,
	FolderSync,
	Loader2,
	Radio,
	TriangleAlert,
} from "lucide-react";
import { type ReactNode, useState } from "react";
import { SettingLabel } from "#/components/destination-header.tsx";
import { FailureList } from "#/components/failure-list.tsx";
import { FrameSection } from "#/components/frame.tsx";
import { Loaded } from "#/components/loaded.tsx";
import { ErrorLine } from "#/components/page.tsx";
import { PullReview } from "#/components/pull-review.tsx";
import { RestoreProgress, TakeOverButton } from "#/components/restore.tsx";
import { SettingRow } from "#/components/setting-row.tsx";
import { StatusIcon } from "#/components/status-icon.tsx";
import { Button } from "#/components/ui/button.tsx";
import { ConfirmButton } from "#/components/ui/confirm-button.tsx";
import { Fact, Facts, MoreInfo } from "#/components/ui/facts.tsx";
import { useJobs } from "#/context/jobs-context.ts";
import type { BackupRun, BackupStatus, BackupView, SyncTarget } from "#/lib/api.ts";
import { type BackupStanding, backupStanding, runParts } from "#/lib/backup-status.ts";
import { formatBytes, timeAgo } from "#/lib/format.ts";
import { backupJobId } from "#/lib/jobs.ts";
import { PAGE_SECTIONS } from "#/lib/page-layout.ts";
import {
	useAllowBackupRemovals,
	useAllowBackupReplacing,
	useBackup,
	useBackupNow,
	useRestore,
	useSyncRescan,
	useTracks,
} from "#/lib/queries.ts";
import { tourTarget } from "#/lib/tutorial-script.ts";
import { cn } from "#/lib/utils.ts";

const songs = (n: number) => `${n.toLocaleString()} ${n === 1 ? "song" : "songs"}`;

const TONE_ICON: Record<BackupStanding["tone"], { icon: ReactNode; className: string }> = {
	busy: {
		icon: <Loader2 className="animate-spin motion-reduce:animate-none" />,
		className: "text-muted-foreground",
	},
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
function useRunDetail(targetId: number, status: BackupStatus): string {
	const job = useJobs().jobs.running.get(backupJobId(targetId));
	if (status.kind === "running" && job) {
		return `${job.done.toLocaleString()} of ${job.total.toLocaleString()} done`;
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
		<SettingRow
			label={
				<span aria-live="polite" {...tourTarget("backup-state")}>
					<SettingLabel
						icon={<span className={className}>{icon}</span>}
						title={title}
						hint={detail}
					/>
				</span>
			}
		>
			<Answer
				targetId={targetId}
				status={status}
				canTakeOver={canTakeOver}
				onSettings={onSettings}
			/>
		</SettingRow>
	);
}

function LastRunRow({ run }: { run: BackupRun | null }) {
	if (run === null) {
		return null;
	}
	const parts = runParts(run);
	return (
		<SettingRow
			label={
				<SettingLabel
					icon={<Clock />}
					title="Last run"
					hint={parts.length > 0 ? parts.join(", ") : "Nothing to do"}
				/>
			}
		>
			<span className="text-muted-foreground text-sm">{timeAgo(run.finishedAt)}</span>
		</SettingRow>
	);
}

function HeldRow({ view, librarySize }: { view: BackupView; librarySize: number | undefined }) {
	const held = view.songsHeld.toLocaleString();
	return (
		<SettingRow
			label={
				<SettingLabel
					icon={<Archive />}
					title="Songs held"
					hint={
						<>
							{view.bytesHeld > 0 ? `${formatBytes(view.bytesHeld)} used` : "Nothing copied yet"}{" "}
							<MoreInfo hint="Files the Backup replaced or removed, and a daily copy of your playlists, tags and cues, take some more. Both go after 30 days." />
						</>
					}
				/>
			}
		>
			<span className="text-sm tabular-nums">
				{librarySize === undefined ? held : `${held} of ${librarySize.toLocaleString()}`}
			</span>
		</SettingRow>
	);
}

/** Songs the Backup cannot hold, as this device only streams them. */
function StreamedRow({ count }: { count: number }) {
	if (count === 0) {
		return null;
	}
	return (
		<SettingRow
			label={
				<SettingLabel
					icon={<Radio />}
					title={`${songs(count)} not included`}
					hint="Streamed from the Remote Library: this device has no file to copy."
				/>
			}
		>
			{null}
		</SettingRow>
	);
}

/** Files in the folder that are not this device's, and the way to bring the songs among them in. */
function ForeignRow({ run, onBringIn }: { run: BackupRun | null; onBringIn: () => void }) {
	if (run === null || run.foreign === 0) {
		return null;
	}
	const files = `${run.foreign.toLocaleString()} other ${run.foreign === 1 ? "file" : "files"} here`;
	return (
		<SettingRow
			label={
				<SettingLabel
					icon={<FileQuestion />}
					title={files}
					hint="Not put there by this device. The Backup leaves them alone."
				/>
			}
		>
			{run.foreignSongs > 0 && (
				<Button size="sm" variant="outline" onClick={onBringIn}>
					Bring {songs(run.foreignSongs)} into your library…
				</Button>
			)}
		</SettingRow>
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
			<section aria-label="Bring songs into your library" className="space-y-3">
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
					<div className={PAGE_SECTIONS}>
						<FrameSection title="Backup" description={<OneWayFacts />} wellClassName="px-4">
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
						</FrameSection>
						{view.lastRun && view.lastRun.failed > 0 && (
							<FailureList messages={view.lastRun.errors} total={view.lastRun.failed} />
						)}
						{backupNow.isError && <ErrorLine>{String(backupNow.error)}</ErrorLine>}
						{children}
					</div>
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
