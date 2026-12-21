import { createContext, type ReactNode, useContext } from "react";
import { ProgressBar } from "#/components/progress-pill.tsx";
import { type Job, timeLeft } from "#/lib/jobs.ts";
import { isJob, itemName, type Progressing, progressCount, timeLeftText } from "#/lib/progress.ts";
import { useNow } from "#/lib/use-now.ts";
import { cn } from "#/lib/utils.ts";

interface ProgressValue {
	done: number;
	total: number;
	/** The item it is on as shown, or `null` between items. */
	current: string | null;
	/** The item in full, for the hint of a shortened one. */
	full: string | null;
	job: Job | null;
}

const ProgressContext = createContext<ProgressValue | null>(null);

function useProgress(): ProgressValue {
	const value = useContext(ProgressContext);
	if (value === null) {
		throw new Error("A part of Progress is used outside one");
	}
	return value;
}

function read(of: Job | Progressing | null): ProgressValue {
	if (of === null) {
		return { done: 0, total: 0, current: null, full: null, job: null };
	}
	const full = of.current || null;
	// A job's item is a path, shortened; plain progress says its item as it should read.
	const job = isJob(of) ? of : null;
	const current = full !== null && job !== null ? itemName(full) : full;
	return { done: of.done, total: of.total, current, full, job };
}

/**
 * How far some work is, as parts: `<Progress of={job}><Progress.Bar /><Progress.Line>
 * <Progress.Current /><Progress.Counts /></Progress.Line></Progress>`. `of` is a job from
 * `useJobs`, or plain `{ done, total, current }`; `null`, or a total of 0, is work not counted yet,
 * whose bar pulses.
 */
export function Progress({
	of,
	className,
	children,
}: {
	of: Job | Progressing | null;
	className?: string | undefined;
	children: ReactNode;
}) {
	return (
		<ProgressContext.Provider value={read(of)}>
			<div className={cn("space-y-1.5", className)}>{children}</div>
		</ProgressContext.Provider>
	);
}

/** The bar. */
function Bar({ label, className }: { label?: string | undefined; className?: string | undefined }) {
	const { done, total } = useProgress();
	return (
		<ProgressBar done={done} total={total} label={label} className={cn("w-full", className)} />
	);
}

/** A quiet line beside the bar: what it is on at the start, the counts at the end. */
function Line({ children }: { children: ReactNode }) {
	return <p className="flex justify-between gap-3 text-muted-foreground text-xs">{children}</p>;
}

/** The item it is on, after `label`; `children` while it is on none. */
function Current({
	label,
	className,
	children,
}: {
	label?: string | undefined;
	className?: string | undefined;
	children?: ReactNode;
}) {
	const { current, full } = useProgress();
	const shown = cn("block min-w-0 truncate text-muted-foreground text-xs", className);
	if (current === null) {
		return children === undefined ? null : <span className={shown}>{children}</span>;
	}
	return (
		<span className={shown} data-hint={full ?? undefined}>
			{label && <span className="text-muted-foreground">{label}</span>}
			{current}
		</span>
	);
}

/**
 * "3 of 12", or for a job "3 of 12 songs"; `children` before there is a count. `counting="current"`
 * counts the item being worked on, for a line that says what it does to it ("Looking up 4 of 12").
 */
function Counts({
	counting = "done",
	children,
}: {
	counting?: "done" | "current";
	children?: ReactNode;
}) {
	const { done, total, job } = useProgress();
	if (total === 0) {
		return children === undefined ? null : <span>{children}</span>;
	}
	const at = counting === "current" ? Math.min(done + 1, total) : done;
	return <span className="shrink-0 tabular-nums">{progressCount(at, total, job?.kind)}</span>;
}

/** About how long a job has left at its pace so far; nothing for plain progress or before a count. */
function TimeLeft() {
	const { job } = useProgress();
	const now = useNow(1000, job !== null);
	if (job === null || job.total === 0) {
		return null;
	}
	return <span>{timeLeftText(timeLeft(job, now))}</span>;
}

Progress.Bar = Bar;
Progress.Line = Line;
Progress.Current = Current;
Progress.Counts = Counts;
Progress.TimeLeft = TimeLeft;
