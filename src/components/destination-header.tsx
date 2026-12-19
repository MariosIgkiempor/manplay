import { Folder } from "lucide-react";
import type { ReactNode } from "react";
import { type Brand, BrandIcon } from "#/components/brand-icon.tsx";
import { PageHeader } from "#/components/page-header.tsx";
import { PlaceCrumb } from "#/components/place-crumb.tsx";
import { PAGE_ART } from "#/lib/page-layout.ts";
import type { PlaceKey, PlaceSection } from "#/lib/places.ts";
import { useDevice } from "#/lib/queries.ts";
import { cn } from "#/lib/utils.ts";
import type { RecordLabel } from "#/lib/vinyl.ts";

/**
 * Top of an import folder's or export destination's page: the shared header with the brand's
 * mark, after an `Export ▾` crumb that jumps between siblings.
 */
export function DestinationHeader({
	section,
	place,
	brand,
	title,
	titleHint,
	meta,
	extra,
	actions,
	toggle,
	tabs,
	record,
}: {
	section: PlaceSection;
	place: PlaceKey;
	brand: Brand;
	title: string;
	/** Hover text for the title, e.g. the full path. */
	titleHint?: string | undefined;
	/** Figures in one row (space, songs synced, file system). */
	meta?: ReactNode;
	/** Anything under the buttons, e.g. format pills. */
	extra?: ReactNode;
	actions?: ReactNode;
	/** An on/off switch at the top right, for sources that can be paused. */
	toggle?: ReactNode;
	/** Tabs on the header's bottom edge. */
	tabs?: ReactNode;
	/** The label of the record in the corner: what the place is and how it stands. */
	record: RecordLabel;
}) {
	const { songs } = useDevice();
	return (
		<PageHeader
			art={<BrandIcon brand={brand} className={PAGE_ART} />}
			// A device that streams its songs has no other places to go to.
			kind={songs === "folder" ? <PlaceCrumb section={section} current={place} /> : undefined}
			badge={toggle}
			title={title}
			titleHint={titleHint}
			meta={meta}
			actions={actions}
			tabs={tabs}
			record={record}
		>
			{extra}
		</PageHeader>
	);
}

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

/** A setting's name with an icon and a line on what it does, for a settings row. */
export function SettingLabel({
	icon,
	title,
	hint,
}: {
	icon: ReactNode;
	title: string;
	hint: ReactNode;
}) {
	return (
		<span className="flex items-start gap-3">
			<span className="mt-0.5 text-muted-foreground [&_svg]:size-4">{icon}</span>
			<span className="space-y-0.5">
				<span className="block">{title}</span>
				<span className="block max-w-sm text-muted-foreground text-xs">{hint}</span>
			</span>
		</span>
	);
}

/** Tabs every source and destination page has: what happened, and how it is set up. */
export type PlaceTab = "history" | "settings";

/** Where a place is on disk or in a share, as one truncated figure; nothing without a path. */
export function FolderFigure({ path }: { path: string | null }) {
	if (path === null) {
		return null;
	}
	return (
		<span className="flex min-w-0 items-center gap-1" data-hint={path}>
			<Folder className="size-3.5 shrink-0" />
			<span className="truncate">{path}</span>
		</span>
	);
}
