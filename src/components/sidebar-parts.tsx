import { Link } from "@tanstack/react-router";
import { ChevronRight } from "lucide-react";
import type { ReactNode } from "react";
import {
	CHEVRON,
	GROUP_HEADING_ATTRIBUTE,
	pageRow,
	rowBase,
	rowClass,
	useRowMatch,
} from "#/components/sidebar-row.ts";
import { type DropZone, useDropZone } from "#/lib/drag-drop.ts";
import { compactCount } from "#/lib/format.ts";
import { typeScale } from "#/lib/type-scale.ts";
import { cn } from "#/lib/utils.ts";

const NO_ZONE: DropZone = {};

/**
 * A group in the sidebar (Backups, Import, USB drives, Playlists, Tags…): a chevron in the left gutter folding
 * its rows away, its icon and name, and an optional action at the right end, shown on hover. With `to` the name opens that page;
 * without, it folds the group too.
 */
export function GroupHeading({
	label,
	icon,
	open,
	shown = open,
	onToggle,
	action,
	to,
	active: activeGiven,
	zone,
}: {
	label: string;
	icon: ReactNode;
	/** As the user left it; the chevron shows this. */
	open: boolean;
	/** Whether its rows show: also while it holds the open page, folded or not (`groupRows`). */
	shown?: boolean;
	onToggle: () => void;
	action?: ReactNode;
	to?: "/backups" | "/import" | "/usb";
	/**
	 * Whether `to` is the page open now, when matching its path is not enough: `/usb` names a
	 * drive in its search, and the drive's own row is the open page then, not the heading.
	 */
	active?: boolean;
	/** What a drag over the heading does: a folded group opens when one rests on it. */
	zone?: DropZone | undefined;
}) {
	const matchRoute = useRowMatch();
	const zoneRef = useDropZone(zone ?? NO_ZONE);
	const active = activeGiven ?? (to ? !!matchRoute({ to }) : false);
	const inner = (
		<>
			<span className="[&_svg]:size-4">{icon}</span>
			<span className="truncate">{label}</span>
		</>
	);
	return (
		<div
			ref={zoneRef}
			{...{ [GROUP_HEADING_ATTRIBUTE]: "" }}
			className={cn("group/row relative transition-[color,background-color]", rowClass(active))}
		>
			<button
				type="button"
				aria-label={open ? `Collapse ${label}` : `Expand ${label}`}
				aria-expanded={shown}
				onClick={onToggle}
				className={CHEVRON}
				style={{ left: 2 }}
			>
				<ChevronRight className={cn("size-3 transition-transform", open && "rotate-90")} />
			</button>
			{to ? (
				<Link to={to} className={rowBase} {...pageRow(label)}>
					{inner}
				</Link>
			) : (
				<button
					type="button"
					onClick={onToggle}
					aria-expanded={shown}
					className={cn(rowBase, "text-left outline-none")}
				>
					{inner}
				</button>
			)}
			{action}
		</div>
	);
}

/** The right end of a sidebar row's text: its count or state, in small mono figures. */
export function RowTrailing({ children, className }: { children: ReactNode; className?: string }) {
	return (
		<span
			className={cn(
				"ml-auto flex h-4 shrink-0 items-center gap-1.5 pl-2 font-mono text-[11px] tabular-nums",
				className,
			)}
		>
			{children}
		</span>
	);
}

/** How many songs a row holds, quiet and compact (1.2K). */
export function RowCount({ n, className }: { n: number; className?: string }) {
	return (
		<RowTrailing className={cn("text-muted-foreground/80", className)}>
			{compactCount(n)}
		</RowTrailing>
	);
}

/**
 * A sidebar section's heading in mono small capitals, with an optional action (e.g. +) lined up
 * with the row ends.
 */
export function SectionLabel({ children, action }: { children: string; action?: ReactNode }) {
	return (
		<div className="flex items-center justify-between pt-1 pr-1 pb-1 pl-5">
			<span className={typeScale.eyebrow}>{children}</span>
			{action}
		</div>
	);
}
