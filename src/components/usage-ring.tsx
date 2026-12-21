import type { ReactNode } from "react";
import { cn } from "#/lib/utils.ts";

/** A small ring of how much of something is used or done, beside a short figure for it. */
export function UsageRing({
	value,
	total,
	children,
	hint,
	warnAbove,
	tone = "neutral",
}: {
	value: number;
	total: number;
	/** The figure in a few characters, e.g. `1,217/1,218`. */
	children: ReactNode;
	/** The figure in words, on hover, e.g. "1,217 of 1,218 songs synced". */
	hint?: string;
	/** Turns the ring amber above this share (0 to 1), e.g. a nearly full drive. */
	warnAbove?: number;
	/** "progress" fills in the accent colour, for things done rather than space taken. */
	tone?: "neutral" | "progress";
}) {
	const share = total > 0 ? Math.min(1, value / total) : 0;
	const warn = warnAbove !== undefined && share > warnAbove;
	let stroke = "stroke-muted-foreground/70";
	if (warn) {
		stroke = "stroke-warning";
	} else if (tone === "progress") {
		stroke = "stroke-primary";
	}
	// A ring, not a bar: the share at a glance in the room of one letter, the words on hover.
	return (
		<span className="flex items-center gap-1.5 whitespace-nowrap" data-hint={hint}>
			<svg aria-hidden="true" viewBox="0 0 16 16" className="size-3.5 shrink-0 -rotate-90">
				<circle cx="8" cy="8" r="6" fill="none" strokeWidth="3" className="stroke-muted" />
				<circle
					cx="8"
					cy="8"
					r="6"
					fill="none"
					strokeWidth="3"
					strokeLinecap={share > 0 && share < 1 ? "round" : "butt"}
					pathLength={100}
					strokeDasharray={`${share * 100} 100`}
					className={cn(
						"transition-[stroke-dasharray] duration-500 ease-out motion-reduce:transition-none",
						stroke,
					)}
				/>
			</svg>
			{children}
		</span>
	);
}
