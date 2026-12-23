import { ArrowRight, ChevronRight, PowerOff } from "lucide-react";
import type { ReactNode } from "react";
import { type Brand, BrandIcon } from "#/components/brand-icon.tsx";
import { type MenuEntry, RowMenu } from "#/components/menu.tsx";
import { ProgressBar } from "#/components/progress-pill.tsx";
import { StatusIcon } from "#/components/status-icon.tsx";
import { PAGE_SIDES, ROW_HOVER } from "#/lib/page-layout.ts";
import { cn } from "#/lib/utils.ts";

/**
 * Icon, name and where; a bar for how full it is; what happened last; one action. The action's
 * column has a width of its own, so the columns before it line up from row to row whatever each
 * row's button says.
 */
const GRID = "grid-cols-[2rem_minmax(0,1.3fr)_minmax(0,1fr)_minmax(0,1fr)_minmax(8rem,auto)_1rem]";

/** How much of something a place holds: the library for a sync, space for a drive. */
export function PlaceFill({
	value,
	total,
	label,
}: {
	value: number;
	total: number;
	label: ReactNode;
}) {
	return (
		<div className="min-w-0 space-y-1.5">
			<div className="truncate text-muted-foreground text-xs tabular-nums">{label}</div>
			<ProgressBar done={Math.min(value, total)} total={Math.max(total, 1)} className="w-full" />
		</div>
	);
}

export interface PlaceRowProps {
	brand: Brand;
	name: string;
	/** Next to the name, e.g. what kind of destination it is. */
	badge?: ReactNode;
	where: ReactNode;
	/** Hover text for `where`, e.g. the full path. */
	whereTitle?: string | undefined;
	/** Left out, the status takes its column too. */
	fill?: ReactNode;
	status: ReactNode;
	action: ReactNode;
	/** Goes to the destination's page. */
	open: () => void;
	menu: readonly MenuEntry[];
}

/** One source or destination. The row opens its page; the action works without opening it. */
export function PlaceRow({
	brand,
	name,
	badge,
	where,
	whereTitle,
	fill,
	status,
	action,
	open,
	menu,
}: PlaceRowProps) {
	const go = open;
	return (
		<RowMenu
			label={name}
			items={[{ label: "Open", icon: <ArrowRight />, onSelect: go }, "separator", ...menu]}
		>
			<div
				className={cn(
					PAGE_SIDES,
					"group grid min-h-16 items-center gap-4 py-3 transition-colors",
					ROW_HOVER,
					GRID,
				)}
			>
				<BrandIcon brand={brand} className="size-8" />
				<button
					type="button"
					onClick={go}
					className="min-w-0 rounded-sm text-left outline-none focus-visible:ring-2 focus-visible:ring-ring/60"
				>
					<span className="flex items-center gap-2">
						<span className="truncate font-medium text-sm">{name}</span>
						{badge}
					</span>
					<span className="block truncate text-muted-foreground text-xs" data-hint={whereTitle}>
						{where}
					</span>
				</button>
				{fill}
				<div
					className={cn(
						"min-w-0 text-muted-foreground text-xs",
						fill === undefined ? "col-span-2" : "truncate",
					)}
				>
					{status}
				</div>
				{/* Right-clicks on the action are its own, not the row's. */}
				<fieldset
					aria-label={`${name} actions`}
					className="flex min-w-0 justify-end"
					onContextMenu={(e) => e.stopPropagation()}
				>
					{action}
				</fieldset>
				<button
					type="button"
					aria-label={`Open ${name}`}
					onClick={go}
					className="text-muted-foreground outline-none hover:text-foreground focus-visible:text-foreground"
				>
					<ChevronRight className="size-4" />
				</button>
			</div>
		</RowMenu>
	);
}

/** Beside a source's name while it is switched off. */
export function OffBadge() {
	return <StatusIcon icon={<PowerOff />} label="Off" />;
}
