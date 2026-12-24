import { Link, useRouterState } from "@tanstack/react-router";
import {
	Archive,
	AudioLines,
	Compass,
	Database,
	Download,
	FolderTree,
	History,
	Library,
	PanelLeft,
	Settings,
	Usb,
	Users,
} from "lucide-react";
import {
	type ReactNode,
	type RefObject,
	useEffect,
	useLayoutEffect,
	useRef,
	useState,
} from "react";
import { createPortal } from "react-dom";
import { BrandMark, Wordmark } from "#/components/brand-mark.tsx";
import { ResizeHandle } from "#/components/resize-handle.tsx";
import { SidebarDeleted } from "#/components/sidebar-deleted.tsx";
import { SidebarGear } from "#/components/sidebar-gear.tsx";
import { SidebarHighlight } from "#/components/sidebar-highlight.tsx";
import { Section } from "#/components/sidebar-parts.tsx";
import { SidebarPlaylists } from "#/components/sidebar-playlists.tsx";
import {
	CURRENT_ROW,
	currentRow,
	GROUP_HEADING_ATTRIBUTE,
	PAGE_LIST_ATTRIBUTE,
	pageRow,
	rowActive,
	useRowMatch,
} from "#/components/sidebar-row.ts";
import { SidebarSmartPlaylists } from "#/components/sidebar-smart-playlists.tsx";
import { BackupsGroup, ImportGroup, RemoteRow } from "#/components/sidebar-sync.tsx";
import { SidebarTagTree } from "#/components/sidebar-tag-tree.tsx";
import { useTutorialShown } from "#/components/tutorial-entries.tsx";
import { PillLight, pillFrame, pillSide } from "#/components/ui/choice-pill.tsx";
import {
	DRAG_SCROLL,
	DROP_HOLD,
	type DragPayload,
	startDrag,
	useDropZone,
} from "#/lib/drag-drop.ts";
import { fitOrInitial, fitWidth, namesAt } from "#/lib/fit-width.ts";
import { LIST_GROUP, useListMotion } from "#/lib/list-motion.ts";
import { reducedMotion, tripMotion } from "#/lib/motion.ts";
import { SIDEBAR_TOGGLE_SLOT } from "#/lib/page-layout.ts";
import { usePillGlide } from "#/lib/pill-glide.ts";
import type { HistorySearch } from "#/lib/place-routes.ts";
import { useDevice, useEditHistoryDevices, useSharingOn } from "#/lib/queries.ts";
import { type OrderList, SIDEBAR_GROUPS, type SidebarGroup } from "#/lib/sidebar-order.ts";
import { floats } from "#/lib/sidebar-view.ts";
import { type TourTarget, tourTarget } from "#/lib/tutorial-script.ts";
import { useUpdateCheck } from "#/lib/updater.ts";
import { useOrderedList } from "#/lib/use-ordered-list.ts";
import { usePaneWidth } from "#/lib/use-pane-width.ts";
import { useBrowsingLists } from "#/lib/use-perform-browse.ts";
import { usePressNavigation } from "#/lib/use-press-navigation.ts";
import { useHeldCount, useRemoteLibrary, useRemoteState } from "#/lib/use-remote-library.ts";
import { useShortcut, useShortcutHint } from "#/lib/use-shortcuts.ts";
import { useLeavePeek, usePeekSlide, useSidebarView } from "#/lib/use-sidebar-view.ts";
import { cn } from "#/lib/utils.ts";

const INITIAL = 240;
const MIN = 200;
const MAX = 400;
/** Folded away, the sidebar is a rail of icons this wide. */
const RAIL = 56;
/** How the floating sidebar stands over the pages: over all they draw, under what opens over them. */
const OVER_PAGES = 40;
/** Dragging the edge this far in folds the sidebar away, and back out past it unfolds it. */
const FOLD_AT = 140;

const GROUPS: OrderList = { kind: "groups" };
const groupKey = (group: SidebarGroup) => group;
const movedGroup = (payload: DragPayload) => (payload.type === "group" ? payload.group : null);
const GROUP_LABELS: Record<SidebarGroup, string> = {
	playlists: "Playlists",
	smart: "Smart playlists",
	tags: "Tags",
};
const GROUP_VIEWS: Record<SidebarGroup, () => ReactNode> = {
	playlists: () => <SidebarPlaylists />,
	smart: () => <SidebarSmartPlaylists />,
	tags: () => <SidebarTagTree />,
};

/**
 * One of the Organise groups, which can be moved above or below the others by dragging its
 * heading: the others slide aside to show where it will go.
 */
function GroupSlot({
	group,
	order,
}: {
	group: SidebarGroup;
	order: ReturnType<typeof useOrderedList<SidebarGroup>>;
}) {
	const zoneRef = useDropZone({
		aim: (payload, share) => (payload.type === "group" ? order.aimAt(group)(payload, share) : null),
		drop: (payload, side) => order.dropAt(group)(payload, side),
	});
	return (
		<div
			ref={zoneRef}
			data-carried={order.isCarried(group)}
			className="transition-opacity"
			onPointerDown={(e) => {
				const heading =
					e.target instanceof Element
						? e.target.closest<HTMLElement>(`[${GROUP_HEADING_ATTRIBUTE}]`)
						: null;
				if (heading !== null) {
					startDrag(e, {
						// Not the group: its top may be far above the heading pinned in view.
						origin: heading,
						face: heading,
						payload: () => ({ type: "group", group, label: GROUP_LABELS[group] }),
					});
				}
			}}
		>
			{GROUP_VIEWS[group]()}
		</div>
	);
}

/** Playlists, smart playlists and tags, in the order the user dragged them into. */
function OrganiseGroups() {
	const order = useOrderedList(GROUPS, SIDEBAR_GROUPS, groupKey, movedGroup);
	return order.shown.map((group) => <GroupSlot key={group} group={group} order={order} />);
}

type NavPage =
	| "/"
	| "/files"
	| "/remote"
	| "/backups"
	| "/import"
	| "/usb"
	| "/metadata"
	| "/perform"
	| "/settings"
	| "/getting-started"
	| "/history";

// The right padding matches a list row's trailing slot.
const linkClass =
	"relative flex items-center gap-2 truncate rounded-md py-1 pr-2 pl-5 text-sm text-muted-foreground transition-colors hover:bg-foreground/[0.04] hover:text-foreground";
const iconLinkClass =
	"relative grid shrink-0 place-items-center rounded-md text-muted-foreground transition-colors hover:bg-foreground/[0.04] hover:text-foreground [&_svg]:size-4";
const activeProps = { className: rowActive } as const;
const ACTIVE_OPTIONS = { exact: true, includeSearch: false } as const;

/** A page as a row: its icon and its name. */
function NavLink({ to, label, icon }: { to: NavPage; label: string; icon: ReactNode }) {
	return (
		<Link
			to={to}
			{...pageRow(label)}
			className={linkClass}
			activeOptions={ACTIVE_OPTIONS}
			activeProps={activeProps}
		>
			<span className="[&_svg]:size-4">{icon}</span>
			{label}
		</Link>
	);
}

/**
 * What the sidebar's lists are for: the Library, where each opens its page, or Perform, where each
 * is what the decks load from. Perform is lit on its page, the Library on every other.
 */
function ModeSwitch() {
	const performing = !!useRowMatch()({ to: "/perform" });
	const browsing = !!useRowMatch()({ to: "/" });
	const pill = useRef<HTMLElement>(null);
	usePillGlide(pill, performing ? "/perform" : "/");
	return (
		<nav
			ref={pill}
			aria-label="Mode"
			// See-through, so Perform's browse highlight shows behind the Library side.
			className={cn(pillFrame(), "flex w-full bg-transparent dark:bg-transparent")}
		>
			<ModeSide to="/" label="Library" icon={<Library />} lit={!performing} page={browsing} />
			<ModeSide
				to="/perform"
				label="Perform"
				icon={<AudioLines />}
				lit={performing}
				page={performing}
				tour="mode-perform"
			/>
		</nav>
	);
}

/** One side of `ModeSwitch`; `page` says the page it leads to is the open one. */
function ModeSide({
	to,
	label,
	icon,
	lit,
	page,
	tour,
}: {
	to: "/" | "/perform";
	label: string;
	icon: ReactNode;
	lit: boolean;
	page: boolean;
	tour?: TourTarget;
}) {
	return (
		<Link
			to={to}
			{...pageRow(label)}
			aria-current={lit ? "true" : undefined}
			{...(tour === undefined ? {} : tourTarget(tour))}
			className={cn(pillSide(lit), "flex-1 justify-center", page && CURRENT_ROW)}
		>
			<PillLight side={to} chosen={lit} />
			{icon}
			{label}
		</Link>
	);
}

/** A page as its icon alone: on the folded rail, and beside the logo. */
function IconLink({
	to,
	search = {},
	label,
	icon,
	dot = false,
	tour,
	className,
}: {
	to: NavPage;
	/** The view of the page it opens. */
	search?: HistorySearch;
	label: string;
	icon: ReactNode;
	/** Something there waits for the user. */
	dot?: boolean;
	tour?: TourTarget;
	className: string;
}) {
	return (
		<Link
			to={to}
			search={search}
			{...(tour === undefined ? {} : tourTarget(tour))}
			{...pageRow(label)}
			data-hint={label}
			aria-label={label}
			className={cn(iconLinkClass, className)}
			activeOptions={ACTIVE_OPTIONS}
			activeProps={activeProps}
		>
			{icon}
			{dot && (
				<span
					className="absolute top-1 right-1 size-2 rounded-full bg-primary"
					aria-hidden="true"
				/>
			)}
		</Link>
	);
}

/**
 * History as an icon, while the library is shared or edits from when it was are kept, with a dot
 * while something in it waits for an answer.
 */
function HistoryLink({ className }: { className: string }) {
	const sharing = useSharingOn();
	const kept = (useEditHistoryDevices().data?.length ?? 0) > 0;
	const held = useHeldCount();
	if (!(sharing || kept)) {
		return null;
	}
	return (
		<IconLink
			to="/history"
			// Where what waits is answered.
			search={held > 0 ? { view: "changes" } : {}}
			label={
				held > 0
					? `History: ${held.toLocaleString()} ${held === 1 ? "needs" : "need"} you`
					: "History"
			}
			icon={<History />}
			dot={held > 0}
			tour="history-link"
			className={className}
		/>
	);
}

/** Getting started (until the tutorial is hidden), History and Settings, as icons. */
function AppLinks({ className }: { className: string }) {
	const updateAvailable = useUpdateCheck().data != null;
	return (
		<>
			{useTutorialShown() && (
				<IconLink
					to="/getting-started"
					label="Getting started"
					icon={<Compass />}
					className={className}
				/>
			)}
			<HistoryLink className={className} />
			<IconLink
				to="/settings"
				label={updateAvailable ? "Settings: an update is ready" : "Settings"}
				icon={<Settings />}
				dot={updateAvailable}
				className={className}
			/>
		</>
	);
}

const RAIL_LINK = "size-9";
/** Its shadow falls on the page alone, not on the bars below. */
const FLOATING_PANE =
	"rounded-r-[14px] border-foreground/10 border-r shadow-2xl [clip-path:inset(0_-4rem_0_0)]";

/**
 * Folded away, the sidebar is a rail of icons: the pages, then the places songs go to and come from.
 * `covered` while the whole sidebar lies over it.
 */
function Rail({ covered }: { covered: boolean }) {
	const pane = useRef<HTMLDivElement>(null);
	usePressNavigation(pane, false);
	const library = useRemoteLibrary();
	const state = useRemoteState();
	const { songs } = useDevice();
	return (
		<div
			ref={pane}
			inert={covered}
			{...{ [PAGE_LIST_ATTRIBUTE]: "" }}
			className="relative isolate flex h-full flex-col items-center gap-3 px-2 py-3"
		>
			<SidebarHighlight aside={pane} />
			<div className="flex items-center pt-1" data-hint="dubpl8">
				<BrandMark className="h-6" />
			</div>
			<nav className="flex flex-col items-center space-y-0.5">
				<IconLink to="/" label="Library" icon={<Library />} className={RAIL_LINK} />
				<IconLink to="/perform" label="Perform" icon={<AudioLines />} className={RAIL_LINK} />
				<IconLink to="/files" label="Files" icon={<FolderTree />} className={RAIL_LINK} />
				<IconLink to="/metadata" label="Metadata" icon={<Database />} className={RAIL_LINK} />
				<IconLink
					to="/remote"
					label={library === null ? "Start a library…" : "Remote Library"}
					icon={<Users />}
					dot={library !== null && (state.kind === "syncing" || state.kind === "needsYou")}
					className={RAIL_LINK}
				/>
				{songs === "folder" && (
					<IconLink to="/backups" label="Backups" icon={<Archive />} className={RAIL_LINK} />
				)}
				<IconLink to="/import" label="Import" icon={<Download />} className={RAIL_LINK} />
				<IconLink to="/usb" label="USB drives" icon={<Usb />} className={RAIL_LINK} />
			</nav>
			<div className="flex-1" />
			<nav className="flex w-full flex-col items-center space-y-0.5 border-hairline border-t pt-2">
				<AppLinks className={RAIL_LINK} />
			</nav>
		</div>
	);
}

/**
 * Open, the sidebar is its mode (the Library or Perform), always in reach, over one list in three sections
 * that fold: what looks after the library, what songs come in from and go out to, and how they are
 * sorted.
 */
function Sections() {
	const moveRows = useListMotion();
	// Perform's highlight walks the lists in Organise, so they show while it is there.
	const browsing = useBrowsingLists();
	return (
		<>
			<ModeSwitch />
			<div
				ref={moveRows}
				data-sidebar-scroll
				{...DRAG_SCROLL}
				// What is scrolled to stops under the pinned heading, not behind it.
				className="-mx-1 min-h-0 flex-1 scroll-pt-8 overflow-y-auto px-1 pointer-coarse:scroll-pt-12"
			>
				<Section label="Manage" name="manage" {...LIST_GROUP}>
					<NavLink to="/files" label="Files" icon={<FolderTree />} />
					<NavLink to="/metadata" label="Metadata" icon={<Database />} />
					<RemoteRow />
					<BackupsGroup />
				</Section>
				<Section label="Import & export" name="transfer" {...LIST_GROUP}>
					<ImportGroup />
					<SidebarGear />
				</Section>
				<Section label="Organize" name="organise" held={browsing} {...LIST_GROUP} {...DROP_HOLD}>
					<OrganiseGroups />
					<SidebarDeleted />
				</Section>
			</div>
		</>
	);
}

/**
 * The whole sidebar. `floating`, it lies over the page as a sheet from the window's edge, and a
 * press on a page's row puts it away.
 */
function Pane({
	ref,
	width,
	floating,
	onLeave,
}: {
	ref: RefObject<HTMLDivElement | null>;
	width: number;
	floating: boolean;
	onLeave: () => void;
}) {
	useCurrentRowInView(ref);
	usePressNavigation(ref, floating);
	return (
		// biome-ignore lint/a11y/noStaticElementInteractions: hears the clicks of the links in it
		// biome-ignore lint/a11y/useKeyWithClickEvents: Enter on a link is a click too
		<div
			ref={ref}
			style={{ width }}
			{...{ [PAGE_LIST_ATTRIBUTE]: "" }}
			onClick={(e) => {
				if (floating && e.target instanceof Element && e.target.closest("a[href]")) {
					onLeave();
				}
			}}
			className={cn(
				"absolute inset-y-0 left-0 isolate flex flex-col gap-3 bg-canvas px-3 py-3",
				floating && FLOATING_PANE,
			)}
		>
			<SidebarHighlight aside={ref} />
			<div className="flex items-center justify-between pt-1 pl-2">
				<Wordmark className="text-xl" />
				<nav className="flex items-center gap-0.5">
					<AppLinks className="size-7" />
				</nav>
			</div>
			<Sections />
		</div>
	);
}

/**
 * The current row, scrolled into view whenever the page changes, and when Perform's highlight
 * comes into the lists, where the row holds it.
 */
function useCurrentRowInView(aside: RefObject<HTMLElement | null>) {
	const href = useRouterState({ select: (s) => s.location.href });
	const browsing = useBrowsingLists();
	// biome-ignore lint/correctness/useExhaustiveDependencies: runs again each time the page changes
	useEffect(() => {
		const row = aside.current ? currentRow(aside.current) : null;
		// Perform's highlight walks the lists a row a step, as fast as the knob turns: each step's
		// row is in view at once, as in the songs, or a smooth scroll still under way for the last
		// step would be cut short by the next and leave the row out of view.
		const still = browsing || window.matchMedia("(prefers-reduced-motion: reduce)").matches;
		row?.scrollIntoView({ block: "nearest", behavior: still ? "auto" : "smooth" });
	}, [aside, href, browsing]);
}

/**
 * Folding to the icon rail and back glides the pages beside the sidebar from its old edge to its
 * new one. The sidebar takes its new width at once and the pages lay out for it once; only their
 * position moves, so nothing is laid out again while they glide. Opening, the pages start over the
 * sidebar and slide off it; folding, they slide over the room the sidebar gave up. A sidebar that
 * `floating` was over the pages already stays over them as they slide out from under it. Call the
 * returned `arm` just before folding; launching folded, or dragging the edge, does not glide.
 */
function useFoldGlide(aside: RefObject<HTMLElement | null>, floating: boolean): () => void {
	const over = useRef(false);
	const from = useRef<number | null>(null);
	// Runs after every render, and acts only on the one that follows `arm`.
	useLayoutEffect(() => {
		const el = aside.current;
		const start = from.current;
		from.current = null;
		const pages = el?.nextElementSibling;
		if (!(el && pages instanceof HTMLElement) || start === null || reducedMotion()) {
			return;
		}
		const end = el.getBoundingClientRect().width;
		if (start !== end) {
			const trip = tripMotion(start - end);
			pages.animate([{ translate: `${start - end}px 0` }, { translate: "0 0" }], trip);
			if (over.current) {
				el.animate([{ zIndex: OVER_PAGES }, { zIndex: OVER_PAGES }], trip);
			}
		}
	});
	return () => {
		over.current = floating;
		from.current = aside.current?.getBoundingClientRect().width ?? null;
	};
}

/**
 * Publishes the sidebar's drawn width as `--sidebar-width` on the document, so the player bar's
 * song column lines up with it while it is dragged, folded or gliding.
 */
function useWidthVariable(aside: RefObject<HTMLElement | null>) {
	useLayoutEffect(() => {
		const el = aside.current;
		if (!el) {
			return;
		}
		const root = document.documentElement;
		const observer = new ResizeObserver(() => {
			root.style.setProperty("--sidebar-width", `${el.getBoundingClientRect().width}px`);
		});
		observer.observe(el);
		return () => {
			observer.disconnect();
			root.style.removeProperty("--sidebar-width");
		};
	}, [aside]);
}

/**
 * The sidebar's fold button. It lives at the status bar's left end, as the side panel's button
 * does at its right, lit while the sidebar is open.
 */
function SidebarToggle({
	collapsed,
	hint,
	onToggle,
}: {
	collapsed: boolean;
	hint: string;
	onToggle: () => void;
}) {
	const [slot, setSlot] = useState<HTMLElement | null>(null);
	useEffect(() => setSlot(document.getElementById(SIDEBAR_TOGGLE_SLOT)), []);
	if (!slot) {
		return null;
	}
	return createPortal(
		<button
			type="button"
			onClick={onToggle}
			aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
			data-hint={hint}
			aria-pressed={!collapsed}
			className={cn(
				"-ml-1.5 grid size-6 shrink-0 place-items-center rounded-md outline-none transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/60 [&_svg]:size-3.5",
				collapsed ? "text-muted-foreground" : "text-primary",
			)}
		>
			<PanelLeft />
		</button>,
		slot,
	);
}

/**
 * The app's left column: pages, sync, playlists and tags. Drag its edge to resize it, or
 * double-click it to fit the names; fold it to an icon rail with the arrow on its edge, the button
 * in the status bar, by dragging it narrow, or with ⌘\. Folded, a pointer resting on the rail's edge
 * slides the whole of it out over the page, until the pointer leaves it.
 */
export function Sidebar() {
	const [width, setWidth] = usePaneWidth({
		key: "manplay.sidebar-width",
		initial: INITIAL,
		min: MIN,
		max: () => MAX,
	});
	const [view, move] = useSidebarView();
	const folded = view !== "open";
	const floating = floats(view);
	const asideRef = useRef<HTMLElement>(null);
	const paneRef = useRef<HTMLDivElement>(null);
	const edgeRef = useRef<HTMLDivElement>(null);
	const armGlide = useFoldGlide(asideRef, floating);
	const setFolded = (next: boolean) => {
		armGlide();
		move(next ? "fold" : "unfold");
	};
	const toggle = () => setFolded(!folded);
	const resize = (to: number) => {
		if (to < FOLD_AT) {
			if (view !== "folded") {
				setFolded(true);
			}
			return;
		}
		if (view === "folded") {
			setFolded(false);
		}
		setWidth(to);
	};
	/** The rail has no names to fit, so there a double-click brings the sidebar back. */
	const fit = () => {
		const pane = paneRef.current;
		if (pane === null) {
			setFolded(false);
			return;
		}
		armGlide();
		setWidth(fitOrInitial(width, fitWidth(namesAt(pane, MIN), { min: MIN, max: MAX }), INITIAL));
	};
	useShortcut("sidebar", toggle);
	const toggleTitle = useShortcutHint("sidebar", folded ? "Expand sidebar" : "Collapse sidebar");
	useWidthVariable(asideRef);
	useLeavePeek(paneRef, view, move);
	usePeekSlide(paneRef, edgeRef, view, move);
	const edge = view === "folded" ? RAIL : width;

	return (
		<aside
			ref={asideRef}
			style={{ width: folded ? RAIL : width, zIndex: floating ? OVER_PAGES : undefined }}
			className="relative shrink-0"
		>
			<SidebarToggle collapsed={folded} hint={toggleTitle} onToggle={toggle} />
			{folded && <Rail covered={floating} />}
			{view !== "folded" && (
				<Pane ref={paneRef} width={width} floating={floating} onLeave={() => move("leave")} />
			)}
			<div ref={edgeRef} style={{ left: edge }} className="absolute inset-y-0 w-0">
				<ResizeHandle
					edge="right"
					width={edge}
					min={RAIL}
					label="Resize sidebar"
					onWidth={resize}
					onDoubleClick={fit}
					onRest={view === "folded" ? () => move("peek") : undefined}
					fold={{ folded, onToggle: toggle }}
				/>
			</div>
		</aside>
	);
}
