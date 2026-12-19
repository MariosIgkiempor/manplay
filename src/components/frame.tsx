import type { ReactNode } from "react";
import { LIST_EDGE } from "#/lib/list-edge-motion.ts";
import { ROWS } from "#/lib/page-layout.ts";
import { cn } from "#/lib/utils.ts";

/** Transitional: being replaced by `Group` and plain rows in a `Screen`'s well. */
export function Framed({
	children,
	className,
}: {
	children: ReactNode;
	className?: string | undefined;
}) {
	return <div className={className}>{children}</div>;
}

/** Transitional: being replaced by `Group` and plain rows in a `Screen`'s well. */
export function WellCard({
	children,
	rows = false,
	className,
	wellClassName,
}: {
	children: ReactNode;
	rows?: boolean;
	className?: string | undefined;
	wellClassName?: string | undefined;
}) {
	return (
		<div {...LIST_EDGE} className={cn(rows && ROWS, className, wellClassName)}>
			{children}
		</div>
	);
}
