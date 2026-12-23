import { CheckCircle2, TriangleAlert } from "lucide-react";
import type { ReactNode } from "react";
import { Timeline } from "#/components/timeline.tsx";
import type { OpCount } from "#/lib/ops.ts";
import { cn } from "#/lib/utils.ts";

/** How something that was just run ended: well or not, what it did by op, and what else to know. */
export function ResultHead({
	title,
	counts,
	children,
}: {
	title: string;
	counts: readonly OpCount[];
	/** Under the counts, such as how many songs a drive holds now. */
	children?: ReactNode;
}) {
	const failed = counts.some(({ op }) => op === "fail");
	const Icon = failed ? TriangleAlert : CheckCircle2;
	return (
		<header className="flex items-start gap-3">
			<Icon
				aria-hidden="true"
				className={cn("mt-0.5 size-6 shrink-0", failed ? "text-warning" : "text-success")}
			/>
			<div className="min-w-0 space-y-1">
				<h2 className="font-semibold text-xl tracking-tight">{title}</h2>
				{counts.length > 0 && <Timeline.Counts counts={counts} />}
				{children}
			</div>
		</header>
	);
}
