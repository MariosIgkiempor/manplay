import { CircleAlert, CircleCheck, X } from "lucide-react";
import { useEffect, useState } from "react";
import { ProgressPill } from "#/components/progress-pill.tsx";
import { StatusNotice } from "#/components/status-notice.tsx";
import { SpinningRecord } from "#/components/vinyl/states.tsx";
import { useDetail } from "#/context/detail-context.ts";
import { useJobs } from "#/context/jobs-context.ts";
import { FINISHED_SHOWN_MS, type StatusEntry, statusEntries, statusSummary } from "#/lib/jobs.ts";
import { tourTarget } from "#/lib/tutorial-script.ts";
import { cn } from "#/lib/utils.ts";

/** A job that just ended: what it did, briefly, before it leaves the bar. */
function FinishedPill({ entry }: { entry: StatusEntry }) {
	const failed = entry.failed > 0;
	return (
		<span className={cn("flex items-center gap-1.5", failed ? "text-warning" : "text-success")}>
			{failed ? <CircleAlert className="size-3.5" /> : <CircleCheck className="size-3.5" />}
			<span className="tabular-nums">
				{entry.outcome ?? (
					<>
						{entry.label}
						{entry.total > 0 && ` ${entry.total}`}
						{failed && `, ${entry.failed} failed`}
					</>
				)}
			</span>
		</span>
	);
}

/**
 * The status bar's background jobs: a pill each with a turning record and its progress, and for a
 * few seconds after one ends, what it did. Pressing one opens the jobs card with the details; pressed again while
 * that card is showing, it closes it.
 */
export function JobPills() {
	const detail = useDetail();
	const { jobs, analysisStopping, stopAnalysis } = useJobs();
	const lastEnd = jobs.finished[0]?.finishedAt ?? null;
	const [now, setNow] = useState(Date.now);
	// Looks again once the job that just ended has had its time in the bar.
	useEffect(() => {
		if (lastEnd === null) {
			return;
		}
		setNow(Date.now());
		const timer = window.setTimeout(
			() => setNow(Date.now()),
			Math.max(0, lastEnd + FINISHED_SHOWN_MS - Date.now()),
		);
		return () => window.clearTimeout(timer);
	}, [lastEnd]);
	const summary = statusSummary(statusEntries(jobs, now));
	if (summary === null) {
		return null;
	}
	const { shown: entry, more } = summary;
	const showing = detail.view?.kind === "jobs";
	const toggle = () => (showing ? detail.close() : detail.open({ kind: "jobs" }));
	const analysing = entry.key === "analysis";
	return (
		<div className="flex shrink-0 items-center gap-1.5">
			<StatusNotice
				tone="primary"
				{...(analysing ? tourTarget("analysis-pill") : {})}
				data-hint="Show what's running"
				aria-label={`${entry.label}${more > 0 ? ` and ${more} more` : ""}: show what's running`}
				aria-pressed={showing}
				onClick={toggle}
				className="outline-none transition-colors hover:bg-primary/10 focus-visible:ring-2 focus-visible:ring-ring/60"
			>
				{entry.finished ? (
					<FinishedPill entry={entry} />
				) : (
					<span className="flex items-center gap-1.5">
						<SpinningRecord className="size-3.5" />
						<ProgressPill
							label={analysing && analysisStopping ? "Stopping analysis…" : entry.label}
							done={entry.done}
							total={entry.total}
							failed={entry.failed}
						/>
					</span>
				)}
				{more > 0 && (
					<span className="ml-0.5 rounded-full bg-primary/15 px-1.5 text-primary-ink tabular-nums">
						+{more}
					</span>
				)}
			</StatusNotice>
			{analysing && !entry.finished && (
				<button
					type="button"
					aria-label="Stop analysis"
					data-hint="Stop analysis (results so far are kept)"
					className="rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-50"
					disabled={analysisStopping}
					onClick={stopAnalysis}
				>
					<X className="size-3.5" />
				</button>
			)}
		</div>
	);
}
