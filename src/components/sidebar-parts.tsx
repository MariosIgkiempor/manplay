import { Link } from "@tanstack/react-router";
import { ChevronRight } from "lucide-react";
import type { ComponentProps, ReactNode } from "react";
import {
	CHEVRON,
	chevronLeft,
	GROUP_HEADING_ATTRIBUTE,
	pageRow,
	rowBase,
	rowClass,
	useRowMatch,
} from "#/components/sidebar-row.ts";
import { type DropZone, useDropZone } from "#/lib/drag-drop.ts";
import { compactCount } from "#/lib/format.ts";
import { inTutorialSandbox } from "#/lib/tutorial-sandbox.ts";
import { typeScale } from "#/lib/type-scale.ts";
import { unfoldOnRest } from "#/lib/use-ordered-list.ts";
import { useStoredFlag } from "#/lib/use-pane-width.ts";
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
	trailing,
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
	/** What its folded rows add up to (a count that waits), at the end like a row's count. */
	trailing?: ReactNode;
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
			{trailing}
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

/** The chevron in the left gutter of a row in a tree, folding what is under it. */
export function FoldButton({
	label,
	open,
	pad,
	onToggle,
}: {
	/** The row's name. */
	label: string;
	open: boolean;
	/** The row's left padding; the chevron sits just before its icon. */
	pad: number;
	onToggle: () => void;
}) {
	return (
		<button
			type="button"
			aria-label={open ? `Collapse ${label}` : `Expand ${label}`}
			aria-expanded={open}
			className={CHEVRON}
			style={{ left: chevronLeft(pad) }}
			onClick={onToggle}
		>
			<ChevronRight className={cn("size-3 transition-transform", open && "rotate-90")} />
		</button>
	);
}

/** The right end of a sidebar row's text: its count or state, in small mono figures. */
export function RowTrailing({ children, className }: { children: ReactNode; className?: string }) {
	return (
		<span
			className={cn(
				"ml-auto flex h-4 shrink-0 items-center gap-1.5 pl-2 font-mono text-2xs tabular-nums",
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
 * A section of the sidebar under a heading in mono small capitals. Pressing the heading folds the
 * section away, remembered on this device. The tutorial keeps it open: its steps point at rows.
 */
export function Section({
	label,
	name,
	held = false,
	children,
	...rest
}: {
	label: string;
	/** Names the fold in what this device remembers. */
	name: string;
	/** Shows its rows, folded or not, while something walks them (Perform's highlight). */
	held?: boolean;
	children: ReactNode;
} & Omit<ComponentProps<"section">, "className">) {
	const [closed, setClosed] = useStoredFlag(`manplay.sidebar.${name}SectionClosed`);
	const shown = !closed || held || inTutorialSandbox();
	const zoneRef = useDropZone(unfoldOnRest(closed, () => setClosed(false)));
	return (
		<section {...rest} className="mt-3 space-y-0.5 first:mt-0">
			<button
				ref={zoneRef}
				type="button"
				aria-expanded={shown}
				onClick={() => setClosed(!closed)}
				className="group/section flex w-full items-center justify-between rounded-md py-1 pr-2 pl-5 outline-none focus-visible:ring-2 focus-visible:ring-ring/60"
			>
				<span className={typeScale.eyebrow}>{label}</span>
				<ChevronRight
					aria-hidden="true"
					className={cn(
						"size-3 text-muted-foreground transition-[opacity,transform] group-hover/section:opacity-100",
						closed ? "opacity-100" : "rotate-90 opacity-60",
					)}
				/>
			</button>
			{shown && children}
		</section>
	);
}
