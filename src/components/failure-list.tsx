import { Timeline } from "#/components/timeline.tsx";
import { type Failure, failureGroups } from "#/lib/failures.ts";

/**
 * What failed: each reason once, with what to do about it, over the files it was the reason for.
 * `total` can be more than `failures`, as a run writes down only so many.
 */
export function FailureList({
	failures,
	total = failures.length,
}: {
	failures: readonly Failure[];
	total?: number;
}) {
	const more = total - failures.length;
	return (
		<section aria-label="Failed" data-copyable className="space-y-2">
			{failureGroups(failures).map(({ title, fix, count, rows }) => (
				<div key={title}>
					<p className="break-words pl-6 text-destructive text-sm">
						{title}
						{count > 1 && rows.length === 0 && ` · ${count.toLocaleString()}`}
					</p>
					{fix !== null && <p className="pl-6 text-muted-foreground text-xs">{fix}</p>}
					{rows.length > 0 && <Timeline.Rows rows={rows} />}
				</div>
			))}
			{more > 0 && (
				<p className="pl-6 text-muted-foreground text-xs">
					and {more.toLocaleString()} more not listed
				</p>
			)}
		</section>
	);
}
