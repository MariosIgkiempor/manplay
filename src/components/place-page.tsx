import type { UseQueryResult } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ArrowLeft, ArrowRight, History, Settings2 } from "lucide-react";
import { type ReactNode, useState } from "react";
import { type Brand, BrandIcon } from "#/components/brand-icon.tsx";
import type { PlaceTab } from "#/components/destination-header.tsx";
import { Loaded } from "#/components/loaded.tsx";
import { EmptyState } from "#/components/page.tsx";
import { Group, Screen } from "#/components/screen.tsx";
import { Button } from "#/components/ui/button.tsx";
import { Segmented } from "#/components/view-toggle.tsx";
import { PAGE_SIDES } from "#/lib/page-layout.ts";
import type { PlaceSection } from "#/lib/places.ts";
import { cn } from "#/lib/utils.ts";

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
		<Screen>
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
		</Screen>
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
	notices,
	main,
	history,
	settings,
	enabled = true,
}: {
	/** The page's header, given the tabs to put on its bottom edge. */
	header: (tabs: ReactNode) => ReactNode;
	/** What went wrong with the page's own controls, at the top of the well on every tab. */
	notices?: ReactNode;
	main?: MainTab;
	history: ReactNode;
	settings: ReactNode;
	enabled?: boolean;
}) {
	const [tab, setTab] = useState<PlaceTab | "main">(main ? "main" : "history");
	const content = { main: main?.content, history, settings }[tab];
	return (
		<Screen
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
			<div className={cn(PAGE_SIDES, "space-y-2 py-3 empty:hidden")}>{notices}</div>
			<div className={cn(!enabled && "opacity-50")} inert={!enabled}>
				{content}
			</div>
		</Screen>
	);
}

/**
 * One source's settings among every one's, on the Import page: a group named after it, with its
 * mark, where it is, its switch and a way to its own page, and its settings as the rows.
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
	/** Where it is, under the name. */
	detail?: string | undefined;
	/** Its on/off switch, for a source that has one. */
	toggle?: ReactNode;
	onOpen: () => void;
	children: ReactNode;
}) {
	return (
		<Group
			title={title}
			icon={<BrandIcon brand={brand} className="size-5 shrink-0 rounded" />}
			description={detail && <span className="block truncate">{detail}</span>}
			action={
				<>
					{toggle}
					<Button variant="outline" size="sm" onClick={onOpen}>
						Open <ArrowRight />
					</Button>
				</>
			}
		>
			{children}
		</Group>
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
