import type { ReactNode } from "react";
import { cn } from "#/lib/utils.ts";
import { FIGURE } from "#/lib/vinyl.ts";

/** A figure (BPM, a count, a size, a time) set in the mono face (`FIGURE`). */
export function Figure({ children, className }: { children: ReactNode; className?: string }) {
	return <span className={cn(FIGURE, className)}>{children}</span>;
}
