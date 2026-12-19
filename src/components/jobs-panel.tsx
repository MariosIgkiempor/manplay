import { useNavigate } from "@tanstack/react-router";
import { CircleAlert, CircleCheck, Settings2, Square, Trash2 } from "lucide-react";
import { EmptyState } from "#/components/page.tsx";
import { ProgressBar } from "#/components/progress-pill.tsx";
import { Button } from "#/components/ui/button.tsx";
import { SpinningRecord } from "#/components/vinyl/states.tsx";
import { useJobs } from "#/context/jobs-context.ts";
import { PanelBarTitle } from "#/context/panel-bar.tsx";
import { duration, timeAgo } from "#/lib/format.ts";
import { baseName } from "#/lib/fs-path.ts";
import {
	type EpochMs,
	elapsed,
	type Job,
	type JobKind,
	percentDone,
	remainingItems,
	timeLeft,
} from "#/lib/jobs.ts";
import { LIST_EDGE } from "#/lib/list-edge-motion.ts";
import { useListMotion } from "#/lib/list-motion.ts";
import { ROWS, WELL } from "#/lib/page-layout.ts";
import { useNow } from "#/lib/use-now.ts";
import { cn } from "#/lib/utils.ts";

/** Items gone past that a running job's card lists; the rest are counted. */
const RECENT_SHOWN = 6;

function seconds(ms: number): number {
	return ms / 1000;
}

/** What one of a job's items is. */
const ITEM: Record<JobKind, string> = {
	sync: "file",
	backup: "file",
	restore: "song",
	analysis: "song",
	analysisSave: "song",
	songFetch: "song",
	waveformUpload: "waveform",
	waveformDownload: "waveform",
	scan: "file",
	usbExport: "song",
};

/** What a job is doing while it has no count: before its first, or in a step that counts nothing. */
function uncounted(job: Job): string {
	switch (job.kind) {
		case "scan":
			return "Looking for added, changed and removed files";
		case "usbExport":
			return "Writing to the drive";
		default:
			return "Getting ready…";
	}
}

/** "1 song", "12 files": what a job's items are, counted. */
function items(job: Pick<Job, "kind">, n: number): string {
	return `${n} ${ITEM[job.kind]}${n === 1 ? "" : "s"}`;
}

/** What the line under the bar says the job is on: analysis runs several songs at once. */
function currentLabel(job: Job): string {
	return job.kind === "analysis" ? "Just finished" : "Now";
}

/** A path or a "Backing up a/b.mp3" line, without its folders. */
function shortName(name: string): string {
	const backingUp = "Backing up ";
	return name.startsWith(backingUp)
		? `${backingUp}${baseName(name.slice(backingUp.length))}`
		: baseName(name);
}

function RunningJob({ job, now }: { job: Job; now: EpochMs }) {
	const navigate = useNavigate();
	const { stopAnalysis, analysisStopping } = useJobs();
	const left = timeLeft(job, now);
	const shown = job.recent.slice(0, RECENT_SHOWN);
	const earlier = job.done - job.doneAtStart - shown.length;
	const analysing = job.kind === "analysis";
	return (
		<section aria-label={job.title}>
			<header className="flex min-h-8 items-center gap-2 px-3 py-1">
				<SpinningRecord className="shrink-0" />
				<h2 className="min-w-0 flex-1 truncate font-medium text-sm">{job.title}</h2>
				{analysing && (
					<>
						<Button
							variant="ghost"
							size="xs"
							onClick={() => void navigate({ to: "/settings", search: { section: "analysis" } })}
						>
							<Settings2 />
							Settings
						</Button>
						<Button variant="ghost" size="xs" disabled={analysisStopping} onClick={stopAnalysis}>
							<Square />
							{analysisStopping ? "Stopping…" : "Stop"}
						</Button>
					</>
				)}
			</header>
			<div className={cn(WELL, "space-y-2 px-3 py-2.5")}>
				<div className="flex items-baseline justify-between gap-3 text-sm tabular-nums">
					<span>{job.total > 0 ? `${job.done} of ${items(job, job.total)}` : uncounted(job)}</span>
					{job.total > 0 && (
						<span className="text-muted-foreground text-xs">{percentDone(job)}%</span>
					)}
				</div>
				<ProgressBar done={job.done} total={job.total} className="w-full" />
				<p className="flex flex-wrap gap-x-3 text-muted-foreground text-xs tabular-nums">
					{job.total > 0 && (
						<>
							<span>{items(job, remainingItems(job))} left</span>
							<span>
								{left === null
									? "Working out the time left…"
									: `About ${duration(seconds(left))} to go`}
							</span>
						</>
					)}
					<span>Running {duration(seconds(elapsed(job, now)))}</span>
					{job.failed > 0 && <span className="text-warning">{job.failed} failed so far</span>}
				</p>
				{job.current !== null && (
					<p className="truncate text-xs" data-hint={job.current}>
						<span className="text-muted-foreground">{currentLabel(job)}: </span>
						{shortName(job.current)}
					</p>
				)}
			</div>
			{shown.length > 0 && (
				<ul aria-label="Done" className="space-y-0.5 px-3 py-2 text-muted-foreground text-xs">
					{shown.map((item) => (
						<li
							key={`${item.name}@${item.at}`}
							className="flex items-center gap-2"
							data-hint={item.name}
						>
							<CircleCheck className="size-3 shrink-0 text-success/70" />
							<span className="truncate">{shortName(item.name)}</span>
						</li>
					))}
					{earlier > 0 && <li className="pl-5">and {earlier} more before</li>}
				</ul>
			)}
		</section>
	);
}

function FinishedJob({ job, now }: { job: Job; now: EpochMs }) {
	const failed = job.failed > 0;
	return (
		<li className="flex items-start gap-3 px-3 py-2.5">
			{failed ? (
				<CircleAlert className="mt-0.5 size-4 shrink-0 text-warning" />
			) : (
				<CircleCheck className="mt-0.5 size-4 shrink-0 text-success" />
			)}
			<div className="min-w-0 flex-1">
				<p className="truncate text-sm">{job.title}</p>
				<p className="flex flex-wrap gap-x-3 text-muted-foreground text-xs tabular-nums">
					{job.outcome ? (
						<span className={cn(failed && "text-warning")}>{job.outcome.detail}</span>
					) : (
						<>
							<span>{items(job, job.total - job.failed)} done</span>
							{failed && <span className="text-warning">{job.failed} failed</span>}
						</>
					)}
					<span>took {duration(seconds(elapsed(job, now)))}</span>
					{job.finishedAt !== null && <span>{timeAgo(job.finishedAt / 1000, now)}</span>}
				</p>
			</div>
		</li>
	);
}

/**
 * The background jobs, from the status bar's progress pills: what each running one is on, what
 * it went past and how much is left, then the jobs that ended this session.
 */
export function JobsPanel() {
	const { jobs, clearFinished } = useJobs();
	const running = [...jobs.running.values()];
	const now = useNow(1000, true);
	const moveRows = useListMotion();
	return (
		<>
			<PanelBarTitle>Background jobs</PanelBarTitle>
			<div className="space-y-4">
				{running.length === 0 && jobs.finished.length === 0 && (
					<EmptyState kind="done" title="Nothing running">
						Syncs, analysis and downloads show here while they run, and once they end.
					</EmptyState>
				)}
				{running.map((job) => (
					<RunningJob key={job.id} job={job} now={now} />
				))}
				{jobs.finished.length > 0 && (
					<section ref={moveRows} {...LIST_EDGE} aria-label="Finished">
						<header className="flex min-h-8 items-center gap-2 px-3 py-1">
							<h2 className="min-w-0 flex-1 truncate font-medium text-sm">Finished</h2>
							<Button variant="ghost" size="xs" onClick={clearFinished}>
								<Trash2 />
								Clear
							</Button>
						</header>
						<ul {...LIST_EDGE} className={ROWS}>
							{jobs.finished.map((job) => (
								<FinishedJob key={`${job.id}@${job.finishedAt}`} job={job} now={now} />
							))}
						</ul>
					</section>
				)}
			</div>
		</>
	);
}
