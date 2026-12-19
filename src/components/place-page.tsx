import type { UseQueryResult } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ArrowLeft, ArrowRight, History, Settings2 } from "lucide-react";
import { type ReactNode, useState } from "react";
import { type Brand, BrandIcon } from "#/components/brand-icon.tsx";
import type { PlaceTab } from "#/components/destination-header.tsx";
import { FrameFooterSlot } from "#/components/form-frame.tsx";
import { Loaded } from "#/components/loaded.tsx";
import { EmptyState } from "#/components/page.tsx";
import { Button } from "#/components/ui/button.tsx";
import { Segmented } from "#/components/view-toggle.tsx";
import { FrameFooterContext } from "#/context/frame-footer.ts";
import { PAGE_BODY, PAGE_SECTIONS, PAGE_WIDTH } from "#/lib/page-layout.ts";
import type { PlaceSection } from "#/lib/places.ts";
import { cn } from "#/lib/utils.ts";

/**
 * A source's, Backup's or drive's page: its header across the top and what is under it, scrolling
 * together, so the header folds away to its tabs as on every page. By default the rest sits in the
 * page's width; `flush` hands it the whole width, for screens with their own layout and pinned bars
 * (a drive's library browser, a sync review), which pin below the header's tabs
 * (`--pinned-header`). Otherwise a `FormFooter` anywhere in it pins to the page's foot.
 */
export function PlaceFrame({
	header,
	children,
	flush = false,
}: {
	header: ReactNode;
	children: ReactNode;
	flush?: boolean;
}) {
	const [footer, setFooter] = useState<HTMLElement | null>(null);
	return (
		// Positioned, so a switch's hidden input scrolls with it instead of lengthening the page behind.
		<main className="relative flex h-full min-h-0 flex-col overflow-y-auto overscroll-contain">
			{header}
			{flush ? (
				<div className="flex flex-1 flex-col">{children}</div>
			) : (
				<>
					<FrameFooterContext.Provider value={footer}>
						<div className={cn(PAGE_WIDTH, PAGE_SECTIONS, "flex-1", PAGE_BODY)}>{children}</div>
					</FrameFooterContext.Provider>
					{/* A form's buttons, pinned to the page's foot while what is above them scrolls. */}
					<FrameFooterSlot
						onSlot={setFooter}
						className={cn(
							PAGE_WIDTH,
							"sticky bottom-0 z-20 shrink-0 border-hairline border-t bg-background pr-4 pb-2 pl-3",
						)}
					/>
				</>
			)}
		</main>
	);
}

/** Where a page whose thing is gone leads back to: the list it was in. */
const BACK: Record<PlaceSection, { to: "/import" | "/backups" | "/usb"; label: string }> = {
	import: { to: "/import", label: "Back to Import" },
	backups: { to: "/backups", label: "Back to Backups" },
	gear: { to: "/usb", label: "Back to USB drives" },
};

/**
 * A page whose thing is not in its list: while the list is read, a
 * placeholder; when reading it failed, what went wrong; else it is no longer there (removed,
 * unplugged): what happened, one sentence, and the way back to the list it was in.
 */
export function PlaceGone({
	section,
	what,
	read,
	icon,
	title,
	children,
}: {
	section: PlaceSection;
	/** What the list holds, in a few words: "your Backups". */
	what: string;
	/** The list the thing is looked for in. */
	read: Pick<UseQueryResult<unknown>, "isPending" | "isError" | "error" | "data" | "refetch">;
	icon: ReactNode;
	title: string;
	children: ReactNode;
}) {
	const back = BACK[section];
	return (
		<main className={PAGE_BODY}>
			<Loaded queries={[read]} what={what}>
				{() => (
					<EmptyState
						kind="gone"
						icon={icon}
						title={title}
						action={
							<Button size="sm" render={<Link to={back.to} />}>
								<ArrowLeft /> {back.label}
							</Button>
						}
					>
						{children}
					</EmptyState>
				)}
			</Loaded>
		</main>
	);
}

/** A page's own first tab, before History and Settings, e.g. a source's "Import". */
export interface MainTab {
	label: string;
	icon: ReactNode;
	content: ReactNode;
}

/**
 * Body of a source page under its header: its own `main` tab when it has one, then
 * History and Settings. A switched-off source shows them faded and out of reach until it is
 * switched back on.
 */
export function PlacePage({
	header,
	main,
	history,
	settings,
	enabled = true,
}: {
	/** The page's header, given the tabs to put on its bottom edge. */
	header: (tabs: ReactNode) => ReactNode;
	main?: MainTab;
	history: ReactNode;
	settings: ReactNode;
	enabled?: boolean;
}) {
	const [tab, setTab] = useState<PlaceTab | "main">(main ? "main" : "history");
	const content = { main: main?.content, history, settings }[tab];
	return (
		<PlaceFrame
			header={header(
				<Segmented
					ruled={false}
					value={tab}
					onChange={setTab}
					label="Page view"
					items={[
						...(main ? [{ value: "main" as const, label: main.label, icon: main.icon }] : []),
						{ value: "history", label: "History", icon: <History /> },
						{ value: "settings", label: "Settings", icon: <Settings2 /> },
					]}
				/>,
			)}
		>
			<div className={cn(!enabled && "opacity-50")} inert={!enabled}>
				{content}
			</div>
		</PlaceFrame>
	);
}

/**
 * One source's settings among every one's, on the Import page: its
 * mark and name, a way to its own page, and its settings under them.
 */
export function PlaceSettingsGroup({
	brand,
	title,
	detail,
	toggle,
	onOpen,
	children,
}: {
	brand: Brand;
	title: string;
	/** Where it is, quietly after the name. */
	detail?: string | undefined;
	/** Its on/off switch, for a source that has one. */
	toggle?: ReactNode;
	onOpen: () => void;
	children: ReactNode;
}) {
	return (
		<section aria-label={title} className="space-y-3">
			<div className="flex items-center gap-3">
				<BrandIcon brand={brand} className="size-7 shrink-0 rounded-md" />
				<div className="min-w-0 flex-1">
					<h2 className="truncate font-medium text-[0.9375rem]">{title}</h2>
					{detail && <p className="truncate text-muted-foreground text-xs">{detail}</p>}
				</div>
				{toggle}
				<Button variant="ghost" size="sm" onClick={onOpen}>
					Open <ArrowRight />
				</Button>
			</div>
			{children}
		</section>
	);
}

export type OverviewTab = "list" | "history" | "settings";

/** The Import page's tabs: every source, then all their history and settings. */
export function OverviewTabs({
	tab,
	onChange,
	list,
}: {
	tab: OverviewTab;
	onChange: (tab: OverviewTab) => void;
	/** The first tab, the list itself, with how many it holds once that is known. */
	list: { label: string; icon: ReactNode; count?: number | undefined };
}) {
	return (
		<Segmented
			ruled={false}
			value={tab}
			onChange={onChange}
			label="Page view"
			items={[
				{ value: "list", label: list.label, icon: list.icon, count: list.count },
				{ value: "history", label: "History", icon: <History /> },
				{ value: "settings", label: "Settings", icon: <Settings2 /> },
			]}
		/>
	);
}
