import { cn } from "#/lib/utils.ts";
import { sideNumber } from "#/lib/vinyl.ts";

/** A place in an order, numbered like a record's sides (A1 to A4, then B1...), in the accent. */
export function SideNumber({ index, className }: { index: number; className?: string }) {
	return (
		<span className={cn("font-mono text-[0.6875rem] text-primary tracking-[0.06em]", className)}>
			{sideNumber(index)}
		</span>
	);
}
