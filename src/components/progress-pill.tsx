import { percentDone } from "#/lib/jobs.ts";
import { cn } from "#/lib/utils.ts";

/** The app's one progress bar; `total` of 0 shows an indeterminate pulse. */
export function ProgressBar({
	done,
	total,
	label,
	className,
}: {
	done: number;
	total: number;
	/** What it measures, for screen readers, where no text beside it says so. */
	label?: string | undefined;
	className?: string;
}) {
	const percent = total === 0 ? 100 : percentDone({ done, total });
	return (
		<div
			role="progressbar"
			aria-label={label}
			aria-valuemin={0}
			aria-valuemax={100}
			aria-valuenow={percent}
			className={cn("h-1 overflow-hidden rounded-full bg-muted", className ?? "w-32")}
		>
			<div
				className={cn(
					"h-full w-full origin-left bg-primary transition-[scale] duration-300 motion-reduce:transition-none",
					total === 0 && "animate-pulse motion-reduce:animate-none",
				)}
				style={{ scale: `${percent / 100} 1` }}
			/>
		</div>
	);
}

/** Status-bar text with a progress bar; `total` of 0 shows an indeterminate pulse. */
export function ProgressPill({
	label,
	done,
	total,
	failed = 0,
}: {
	label: string;
	done: number;
	total: number;
	/** Items that went wrong so far, shown after the count when there are any. */
	failed?: number;
}) {
	return (
		<div className="flex items-center gap-2 text-primary">
			<span className="tabular-nums">
				{label}
				{total > 0 && ` ${done}/${total}`}
				{failed > 0 && <span className="text-warning"> · {failed} failed</span>}
			</span>
			<ProgressBar done={done} total={total} />
		</div>
	);
}
