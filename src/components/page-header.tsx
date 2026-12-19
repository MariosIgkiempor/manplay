import { Check, ChevronRight, FileOutput, Pencil, Play, Trash2, X } from "lucide-react";
import {
	type FormEvent,
	type ReactNode,
	useEffect,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import { AlbumArt } from "#/components/album-art.tsx";
import { ExportNameField } from "#/components/export-name-field.tsx";
import { HeaderMenu, type HeaderMenuEntry } from "#/components/header-menu.tsx";
import { Button } from "#/components/ui/button.tsx";
import { ButtonGroup } from "#/components/ui/button-group.tsx";
import { Input } from "#/components/ui/input.tsx";
import { usePlayer } from "#/context/player-context.ts";
import { groupAlbums } from "#/lib/albums.ts";
import type { Track } from "#/lib/api.ts";
import { type ExportNameProp, exportNameMenuLabel } from "#/lib/export-name.ts";
import { usePageEdit } from "#/lib/page-edit.ts";
import { PAGE_ART, PAGE_SIDES } from "#/lib/page-layout.ts";
import { cn } from "#/lib/utils.ts";

/** Four album covers in a grid, one cover when fewer albums exist, or `fallback` for none. */
export function Cover({
	tracks,
	fallback,
	className = "size-28",
}: {
	tracks: readonly Track[];
	fallback: ReactNode;
	className?: string;
}) {
	const covers = useMemo(() => groupAlbums(tracks).map((a) => a.coverTrackId), [tracks]);
	const frame = cn(
		"shrink-0 overflow-hidden rounded-lg shadow-md ring-1 ring-foreground/10",
		className,
	);
	if (covers.length >= 4) {
		return (
			<div className={cn(frame, "grid grid-cols-2 grid-rows-2")}>
				{covers.slice(0, 4).map((id) => (
					<AlbumArt key={id} trackId={id} className="size-full" />
				))}
			</div>
		);
	}
	if (covers.length > 0) {
		return <AlbumArt trackId={covers[0] ?? 0} className={frame} />;
	}
	return (
		<div className={cn(frame, "flex items-center justify-center bg-muted text-muted-foreground")}>
			{fallback}
		</div>
	);
}

/** The title, swapping for a text field while it is being renamed. */
function Title({
	title,
	editing,
	initial,
	onSubmit,
	onCancel,
}: {
	title: string;
	editing: boolean;
	initial: string;
	onSubmit: (value: string) => void;
	onCancel: () => void;
}) {
	const [text, setText] = useState(initial);
	useEffect(() => {
		if (editing) {
			setText(initial);
		}
	}, [editing, initial]);
	if (!editing) {
		return (
			<h1 className="truncate font-semibold text-lg tracking-tight" data-hint={title}>
				{title}
			</h1>
		);
	}
	const submit = (e: FormEvent) => {
		e.preventDefault();
		if (text.trim() !== "") {
			onSubmit(text.trim());
		}
	};
	return (
		<form onSubmit={submit} className="flex items-center gap-1.5">
			<Input
				autoFocus
				value={text}
				onChange={(e) => setText(e.target.value)}
				onKeyDown={(e) => e.key === "Escape" && onCancel()}
				aria-label="Name"
				className="h-9 max-w-md font-semibold text-lg"
			/>
			<Button type="submit" size="icon" aria-label="Save name">
				<Check />
			</Button>
			<Button
				type="button"
				size="icon"
				variant="ghost"
				aria-label="Cancel rename"
				onClick={onCancel}
			>
				<X />
			</Button>
		</form>
	);
}

/** A plain title as the page's heading, with hover text; anything else as it is. */
function HeaderTitle({
	title,
	hint,
	size,
}: {
	title: ReactNode;
	hint: string | undefined;
	size: string;
}) {
	if (typeof title !== "string") {
		return title;
	}
	return (
		<h1 className={cn("truncate font-semibold tracking-tight", size)} data-hint={hint ?? title}>
			{title}
		</h1>
	);
}

const VARIANTS = {
	/** A full page: the band runs edge to edge under the page's own padding. */
	page: {
		band: `border-hairline border-b ${PAGE_SIDES} pt-5`,
		bottom: "pb-4",
		gap: "gap-4",
		title: "text-xl",
		small: "text-sm",
	},
	/** A drawer or the split: the band bleeds over the panel's 1.25rem padding to its edges. */
	panel: {
		band: "-mx-5 -mt-5 border-hairline border-b px-5 pt-5",
		bottom: "pb-4",
		gap: "gap-4",
		title: "text-lg",
		small: "text-xs",
	},
	/** Inside other content: no band, same layout. */
	plain: { band: "", bottom: "", gap: "gap-5", title: "text-xl", small: "text-xs" },
} as const;

/**
 * The one header every page and panel has: cover or icon, what kind of thing it is, its title,
 * figures, and its buttons. Tabs, when there are some, sit on the header's bottom edge.
 */
/** Whether a slot was given something to show. */
const shows = (node: ReactNode) => node !== undefined && node !== null && node !== false;

/** What the page is (a crumb, an icon) on the left, a status or switch on the right. */
function KindLine({ kind, badge, size }: { kind: ReactNode; badge: ReactNode; size: string }) {
	return (
		<div
			className={cn(
				"flex items-center justify-between gap-3 text-muted-foreground [&_svg]:size-3.5",
				size,
			)}
		>
			<div className="flex min-w-0 flex-wrap items-center gap-1.5">{kind}</div>
			{badge}
		</div>
	);
}

/** The page's figures on their own line under the title. */
function MetaLine({ meta, size }: { meta: ReactNode; size: string }) {
	if (!shows(meta)) {
		return null;
	}
	return (
		<div
			className={cn(
				"flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 pt-0.5 text-muted-foreground tabular-nums",
				size,
			)}
		>
			{meta}
		</div>
	);
}

/** The title, with the page's figures on the same baseline when they go there. */
function TitleLine({ title, meta }: { title: ReactNode; meta: ReactNode }) {
	if (!shows(meta)) {
		return <div className="min-w-0 flex-1 basis-40">{title}</div>;
	}
	return (
		<div className="flex min-w-0 flex-1 basis-40 items-baseline gap-3 [&>h1]:shrink-0">
			{title}
			<div className="flex min-w-0 items-baseline gap-3 truncate text-muted-foreground text-sm tabular-nums">
				{meta}
			</div>
		</div>
	);
}

export function PageHeader({
	art = null,
	kind,
	badge,
	title,
	titleHint,
	titleIcon,
	subtitle,
	meta,
	actions,
	children,
	tabs,
	search,
	below,
	variant = "page",
}: {
	/** A cover or brand at the start; app pages have none. */
	art?: ReactNode;
	/**
	 * Where this is, before the title: a crumb that moves between siblings, or a tag's parents.
	 * Words that only say what kind of page it is belong nowhere: the sidebar already says it.
	 */
	kind?: ReactNode;
	/** A status or switch at the top right, e.g. a source's on/off switch. */
	badge?: ReactNode;
	/** The title, or a field while it is being renamed. */
	title: ReactNode;
	/** Hover text for a plain title, e.g. where it is on disk. */
	titleHint?: string | undefined;
	/** Right before the title, centred on its line, such as a tag's icon (page headers only). */
	titleIcon?: ReactNode;
	/** A line under the title, e.g. the artist (panels only). */
	subtitle?: ReactNode;
	/** Figures beside the title: counts, sizes, how far along. */
	meta?: ReactNode;
	actions?: ReactNode;
	/** Extra content under the title line, such as subtags. */
	children?: ReactNode;
	/** Tabs along the bottom edge. */
	tabs?: ReactNode;
	/** The page's search, at the tabs' right end and pinned with them (page headers only). */
	search?: ReactNode;
	/** A row under the tabs, pinned with them, e.g. what to do with a selection (page headers only). */
	below?: ReactNode;
	variant?: keyof typeof VARIANTS;
}) {
	if (variant === "page") {
		return (
			<CompactHeader
				art={art}
				kind={kind}
				badge={badge}
				title={<HeaderTitle title={title} hint={titleHint} size="text-lg" />}
				titleIcon={titleIcon}
				meta={meta}
				actions={actions}
				tabs={tabs}
				search={search}
				below={below}
			>
				{children}
			</CompactHeader>
		);
	}
	const v = VARIANTS[variant];
	const hasTabs = shows(tabs);
	const hasTop = kind !== undefined || badge !== undefined;
	return (
		<header className={cn("shrink-0", v.band, hasTabs ? "pb-0" : v.bottom)}>
			{/* The title lines up with the top of the art; actions sit on the title's line, right. */}
			<div className={cn("flex items-start", v.gap, hasTabs && v.bottom)}>
				{art}
				<div className="min-w-0 flex-1 space-y-1">
					{hasTop && <KindLine kind={kind} badge={badge} size={v.small} />}
					{/* The buttons drop under the title once the two no longer fit side by side. */}
					<div className="flex flex-wrap items-start gap-x-3 gap-y-2">
						<TitleLine
							title={<HeaderTitle title={title} hint={titleHint} size={v.title} />}
							meta={null}
						/>
						{actions && (
							<ButtonGroup size="sm" className="mt-0.5">
								{actions}
							</ButtonGroup>
						)}
					</div>
					{subtitle !== undefined && (
						<div className="truncate text-muted-foreground text-sm">{subtitle}</div>
					)}
					<MetaLine meta={meta} size={v.small} />
					{children && <div className="pt-2">{children}</div>}
				</div>
			</div>
			<div className="-mb-px empty:hidden">{tabs}</div>
		</header>
	);
}

/** The start of a page header's title line: its mark, where it is, its title and its figures. */
function Lead({
	art,
	kind,
	title,
	titleIcon,
	meta,
}: {
	art: ReactNode;
	kind: ReactNode;
	title: ReactNode;
	titleIcon: ReactNode;
	meta: ReactNode;
}) {
	return (
		<div className="flex min-w-0 flex-1 basis-60 items-center gap-3 py-2">
			{art}
			{shows(kind) && (
				<span className="flex shrink-0 items-center gap-1.5 text-muted-foreground text-sm [&_svg]:size-3.5">
					{kind}
					<ChevronRight aria-hidden="true" className="text-muted-foreground/50" />
				</span>
			)}
			{/* Centred on the line beside the title, so the title and figures keep one baseline. */}
			{shows(titleIcon) && <span className="-mr-1.5 flex shrink-0 items-center">{titleIcon}</span>}
			<div className="flex min-w-0 items-baseline gap-3 [&>h1]:min-w-12 [&>h1]:shrink [&>h1]:truncate">
				{title}
				{shows(meta) && (
					// The figures are the first thing to go in a narrow page.
					<div className="flex min-w-0 shrink-[99] items-center gap-3 truncate text-muted-foreground text-sm tabular-nums @max-2xl/main:hidden">
						{meta}
					</div>
				)}
			</div>
		</div>
	);
}

/** The end of a page header's title line: a status or switch, then the buttons. */
function Side({ badge, actions }: { badge: ReactNode; actions: ReactNode }) {
	if (!(shows(badge) || shows(actions))) {
		return null;
	}
	return (
		<div className="ml-auto flex shrink-0 items-center gap-2 py-2 @max-md/main:max-w-full @max-md/main:shrink @max-md/main:flex-wrap @max-md/main:justify-end">
			{badge}
			{shows(actions) && <ButtonGroup>{actions}</ButtonGroup>}
		</div>
	);
}

/**
 * A full page's header, the same on every page. The title line holds a small mark, where the page
 * is, its title and figures, and its buttons at the right. Under it, when the page has them, the
 * tabs sit on the header's bottom edge with the page's search and sort at the right. The header
 * stays at the top while the page scrolls, so the page's buttons are always in reach.
 */
function CompactHeader({
	art,
	kind,
	badge,
	title,
	titleIcon,
	meta,
	actions,
	tabs,
	search,
	below,
	children,
}: {
	art: ReactNode;
	kind: ReactNode;
	badge: ReactNode;
	title: ReactNode;
	titleIcon: ReactNode;
	meta: ReactNode;
	actions: ReactNode;
	tabs: ReactNode;
	search: ReactNode;
	below: ReactNode;
	children: ReactNode;
}) {
	const ref = useRef<HTMLElement>(null);
	const hasTabs = shows(tabs) || shows(search);
	useLayoutEffect(() => {
		const header = ref.current;
		const page = header?.parentElement;
		if (!(header && page)) {
			return;
		}
		// The header stays put. What else the page pins goes under it (`--pinned-header`), within
		// what is left of the page's height (`--page-height`).
		const measure = () => {
			page.style.setProperty("--pinned-header", `${header.offsetHeight}px`);
			page.style.setProperty("--page-height", `${page.clientHeight}px`);
		};
		measure();
		const watch = new ResizeObserver(measure);
		watch.observe(header);
		watch.observe(page);
		return () => watch.disconnect();
	}, []);
	return (
		<header
			ref={ref}
			className={cn(
				"sticky top-0 z-30 shrink-0 border-hairline border-b bg-background",
				PAGE_SIDES,
			)}
		>
			{/* Where and what, then the buttons; they drop under a long title instead of squeezing it. */}
			<div className={cn("flex min-h-12 flex-wrap items-center gap-x-4", hasTabs && "pt-1")}>
				<Lead art={art} kind={kind} title={title} titleIcon={titleIcon} meta={meta} />
				<Side badge={badge} actions={actions} />
			</div>
			{shows(children) && <div className="pb-3">{children}</div>}
			{hasTabs && (
				<div className="flex min-h-9 items-end gap-x-4">
					{shows(tabs) && (
						// Without a search of its own the tabs take the spare room, for whatever they bring along.
						<div className={cn("-mb-px min-w-0", shows(search) ? "shrink" : "flex-1")}>{tabs}</div>
					)}
					{shows(search) && (
						// Room for typing only while the search is open; folded, the tabs get the space.
						<div className="ml-auto flex min-w-fit max-w-md flex-1 items-center justify-end self-center pb-px has-[[data-search-open]]:min-w-64">
							{search}
						</div>
					)}
				</div>
			)}
			{hasTabs && shows(below) && <div className="pt-1 pb-2">{below}</div>}
		</header>
	);
}

interface CollectionProps {
	/** Where this is, e.g. a tag's parents; none for a playlist. */
	kind?: ReactNode;
	title: string;
	/** Text the rename field starts with; defaults to the title. */
	renameFrom?: string;
	meta: ReactNode;
	tracks: readonly Track[];
	/** Shown in place of the cover while no song has artwork. */
	fallbackIcon: ReactNode;
	onRename: (name: string) => void;
	onDelete: () => void;
	/** Shared / Private switch at the top right (shown while in a shared library). */
	sharing?: ReactNode;
	/** More ⋯ rows, between Rename and Delete. */
	menuExtra?: readonly HeaderMenuEntry[];
	/** Extra content under the buttons, such as subtags. */
	children?: ReactNode;
	/** How the songs are sorted (a `SortMenu` as a segment), before Play. */
	sort?: ReactNode;
	/** Before the title, such as a tag's icon. */
	titleIcon?: ReactNode;
	/** The name it is exported as onto drives and servers, set from ⋯. */
	exportName?: ExportNameProp | undefined;
}

/** Header of a playlist or tag page: covers, name, figures, Play, and Rename / Delete under ⋯. */
export function CollectionHeader({
	kind,
	title,
	renameFrom,
	meta,
	tracks,
	fallbackIcon,
	onRename,
	onDelete,
	sharing,
	menuExtra = [],
	children,
	sort,
	titleIcon,
	exportName,
}: CollectionProps) {
	const player = usePlayer();
	const [editing, setEditing] = useState(false);
	const [editingExport, setEditingExport] = useState(false);
	usePageEdit(exportName?.item ?? null, "export-name", () => setEditingExport(true));
	return (
		<PageHeader
			art={<Cover tracks={tracks} fallback={fallbackIcon} className={PAGE_ART} />}
			kind={kind}
			title={
				<Title
					title={title}
					editing={editing}
					initial={renameFrom ?? title}
					onSubmit={(name) => {
						setEditing(false);
						onRename(name);
					}}
					onCancel={() => setEditing(false)}
				/>
			}
			titleIcon={titleIcon}
			badge={sharing}
			meta={
				exportName === undefined ? (
					meta
				) : (
					<>
						{meta}
						<ExportNameField
							value={exportName.value}
							ownName={exportName.ownName}
							editing={editingExport}
							onEdit={() => setEditingExport(true)}
							onDone={() => setEditingExport(false)}
							onSave={exportName.onSave}
						/>
					</>
				)
			}
			actions={
				<>
					{sort}
					<Button disabled={tracks.length === 0} onClick={() => player.play(tracks, 0)}>
						<Play /> Play
					</Button>
					<HeaderMenu
						entries={[
							{
								label: "Rename",
								icon: <Pencil />,
								onSelect: () => setEditing(true),
								disabled: editing,
							},
							exportName !== undefined && {
								label: exportNameMenuLabel(exportName.value),
								icon: <FileOutput />,
								onSelect: () => setEditingExport(true),
								disabled: editingExport,
							},
							"separator",
							...menuExtra,
							"separator",
							{ label: "Delete…", icon: <Trash2 />, onSelect: onDelete, destructive: true },
						]}
					/>
				</>
			}
		>
			{children}
		</PageHeader>
	);
}
