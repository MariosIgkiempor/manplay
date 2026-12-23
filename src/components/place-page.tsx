import type { UseQueryResult } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ArrowLeft, ArrowRight, History, Settings2 } from "lucide-react";
import {
	createContext,
	isValidElement,
	type ReactElement,
	type ReactNode,
	useContext,
} from "react";
import { type Brand, BrandIcon } from "#/components/brand-icon.tsx";
import { Loaded } from "#/components/loaded.tsx";
import { EmptyState } from "#/components/page.tsx";
import { PageHeader } from "#/components/page-header.tsx";
import { PlaceCrumb } from "#/components/place-crumb.tsx";
import { Group, Screen } from "#/components/screen.tsx";
import { Button } from "#/components/ui/button.tsx";
import { Segmented } from "#/components/view-toggle.tsx";
import { isFragment } from "#/lib/fragment.ts";
import { PAGE_ART } from "#/lib/page-layout.ts";
import type { PlaceKey, PlaceSection } from "#/lib/places.ts";
import { useDevice } from "#/lib/queries.ts";
import type { TourTarget } from "#/lib/tutorial-script.ts";
import { useSwapMotion } from "#/lib/use-swap-motion.ts";
import { cn } from "#/lib/utils.ts";
import type { RecordLabel } from "#/lib/vinyl.ts";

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
}: {
	section: PlaceSection;
	/** What the list holds, in a few words: "your Backups". */
	what: string;
	/** The list the thing is looked for in. */
	read: Pick<UseQueryResult<unknown>, "isPending" | "isError" | "error" | "data" | "refetch">;
	icon: ReactNode;
	title: string;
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
					/>
				)}
			</Loaded>
		</Screen>
	);
}

/** What a tab shows in the tab row. */
interface TabSpec {
	name: string;
	label: string;
	icon: ReactNode;
	count?: number | undefined;
	/** The tutorial's name for the tab, when it lights it. */
	tour?: TourTarget;
}

/** One tab of a place's page: its name, its label in the tab row, and what it shows when open. */
function PlaceTab({ children }: TabSpec & { children: ReactNode }) {
	return children;
}

/** What the place did, newest first. */
function HistoryTab({ children }: { children: ReactNode }) {
	return children;
}

/** How the place is set up. */
function SettingsTab({ children }: { children: ReactNode }) {
	return children;
}

/** The tab a child of `PlacePage` is, when it is one. */
function tabOf(child: ReactNode): TabSpec | null {
	if (!isValidElement(child)) {
		return null;
	}
	if (child.type === HistoryTab) {
		return { name: "history", label: "History", icon: <History /> };
	}
	if (child.type === SettingsTab) {
		return { name: "settings", label: "Settings", icon: <Settings2 /> };
	}
	if (child.type === PlaceTab) {
		const { name, label, icon, count, tour } = child.props as TabSpec;
		return { name, label, icon, count, ...(tour && { tour }) };
	}
	return null;
}

/** The page's tab row, for its header to put on its bottom edge. */
const TabRowContext = createContext<ReactNode>(null);

/**
 * The page's parts in order, each with a key made of where it sits, arrays and fragments opened so
 * that tabs given under one condition count.
 */
function partsOf(children: ReactNode, at = "p"): { key: string; part: ReactNode }[] {
	if (Array.isArray(children)) {
		return children.flatMap((child: ReactNode, i) => partsOf(child, `${at}.${i}`));
	}
	if (children === null || children === undefined || typeof children === "boolean") {
		return [];
	}
	if (isValidElement<{ children?: ReactNode }>(children) && isFragment(children.type)) {
		return partsOf(children.props.children, at);
	}
	return [{ key: at, part: children }];
}

/** A part shown as it is, under the key `PlacePage` gives it. */
function Part({ children }: { children: ReactNode }) {
	return children;
}

/**
 * The page of a place (the Remote Library, a Backup, a USB drive, the rekordbox file, a source
 * folder): its header with the tabs on its bottom edge, then the open tab. Its children are the
 * parts, in the order the well shows them: `PlacePage.Header`, the tabs (`PlacePage.Tab`,
 * `PlacePage.History`, `PlacePage.Settings`), of which only the open one shows, and anything else
 * as it is, such as what went wrong (`PageErrors`) or a dialog. A place that is switched off
 * (`enabled`) shows its tabs faded and out of reach until it is switched back on.
 */
export function PlacePage<T extends string>({
	label,
	tab,
	onTab,
	enabled = true,
	className,
	children,
}: {
	/** The tab row's name for a screen reader: "Backup view". */
	label: string;
	tab: T;
	onTab: (tab: T) => void;
	enabled?: boolean;
	/** For the well: e.g. `flex flex-col` while the open tab fills it. */
	className?: string | undefined;
	children: ReactNode;
}) {
	const parts = partsOf(children);
	const header = parts.find(({ part }) => isValidElement(part) && part.type === PlaceHeader)?.part;
	const tabs = parts.flatMap(({ part }) => tabOf(part) ?? []);
	const row = tabs.length > 0 && (
		<Segmented
			ruled={false}
			value={tab}
			// The tabs are the page's own, so a name the row gives back is one of `T`.
			onChange={(next) => onTab(next as T)}
			label={label}
			items={tabs.map(({ name, ...item }) => ({ value: name, ...item }))}
		/>
	);
	const swap = useSwapMotion(tab, "folds-in");
	return (
		<TabRowContext.Provider value={row}>
			<Screen header={header} className={className}>
				{parts.map(({ key, part }) => {
					if (part === header) {
						return null;
					}
					const spec = tabOf(part);
					if (spec === null) {
						return <Part key={key}>{part}</Part>;
					}
					return (
						spec.name === tab && (
							// Without a box of its own while on, so a tab that fills the well still does.
							<div
								key={key}
								className={cn(enabled ? "contents" : "opacity-50", swap)}
								inert={!enabled}
							>
								{part}
							</div>
						)
					);
				})}
			</Screen>
		</TabRowContext.Provider>
	);
}

/**
 * Top of a place's page: its mark and an `Import ▾` crumb that jumps between its siblings (on a
 * device with a library folder), its title and figures, its buttons, and the page's tabs on the
 * bottom edge. `beside` sits at the end of the tab row, such as the open tab's search.
 */
function PlaceHeader({
	place,
	title,
	titleHint,
	meta,
	actions,
	toggle,
	beside,
	record,
}: {
	/** Which place it is, for its mark and the crumb; the Remote Library has neither. */
	place?: { section: PlaceSection; key: PlaceKey; brand: Brand };
	title: string;
	/** Hover text for the title, e.g. the full path. */
	titleHint?: string | undefined;
	/** Figures in one row (space, songs synced, file system). */
	meta?: ReactNode;
	actions?: ReactNode;
	/** An on/off switch at the top right, for sources that can be paused. */
	toggle?: ReactNode;
	beside?: ReactElement | false;
	/** The label of the record in the corner: what the place is and how it stands. */
	record: RecordLabel;
}) {
	const { songs } = useDevice();
	const row = useContext(TabRowContext);
	return (
		<PageHeader
			art={place && <BrandIcon brand={place.brand} className={PAGE_ART} />}
			// A device that streams its songs has no other places to go to.
			kind={
				place && songs === "folder" ? (
					<PlaceCrumb section={place.section} current={place.key} />
				) : undefined
			}
			badge={toggle}
			title={title}
			titleHint={titleHint}
			meta={meta}
			actions={actions}
			tabs={
				beside ? (
					<div className="flex min-w-0 items-end gap-4 overflow-hidden">
						{row}
						{beside}
					</div>
				) : (
					row
				)
			}
			record={record}
		/>
	);
}

PlacePage.Header = PlaceHeader;
PlacePage.Tab = PlaceTab;
PlacePage.History = HistoryTab;
PlacePage.Settings = SettingsTab;

/**
 * One source's settings among every one's, on the Import page: a group named after it, with its
 * mark, its switch and a way to its own page, and its settings as the rows.
 */
export function PlaceSettingsGroup({
	brand,
	title,
	toggle,
	onOpen,
	children,
}: {
	brand: Brand;
	title: string;
	/** Its on/off switch, for a source that has one. */
	toggle?: ReactNode;
	onOpen: () => void;
	children: ReactNode;
}) {
	return (
		<Group
			title={title}
			icon={<BrandIcon brand={brand} className="size-5 shrink-0 rounded" />}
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
