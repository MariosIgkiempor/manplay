import { Link, type LinkProps } from "@tanstack/react-router";
import { ChevronRight } from "lucide-react";
import type { ReactNode } from "react";
import { FRAME, WELL_ROWS } from "#/lib/page-layout.ts";

/** A row that opens a page, as tall as a finger needs. */
export function PhoneLink({
	icon,
	label,
	trailing,
	...link
}: {
	icon: ReactNode;
	label: string;
	trailing?: ReactNode;
} & Pick<LinkProps, "to" | "search">) {
	return (
		<Link
			{...link}
			className="flex min-h-12 items-center gap-3 px-4 py-2 outline-none focus-visible:bg-muted/40 [&_svg]:size-4 [&_svg]:shrink-0"
		>
			<span className="text-muted-foreground">{icon}</span>
			<span className="min-w-0 flex-1 truncate">{label}</span>
			{trailing && <span className="text-muted-foreground text-sm tabular-nums">{trailing}</span>}
			<ChevronRight className="text-muted-foreground" />
		</Link>
	);
}

/** Rows that belong together, with the name of the group above them. */
export function PhoneRows({ title, children }: { title?: string; children: ReactNode }) {
	return (
		<section className="space-y-2">
			{title && <h2 className="px-1 font-medium text-muted-foreground text-sm">{title}</h2>}
			<div className={FRAME}>
				<div className={WELL_ROWS}>{children}</div>
			</div>
		</section>
	);
}
