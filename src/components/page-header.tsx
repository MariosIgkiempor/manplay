import { Check, ChevronRight, FileOutput, Pencil, Trash2, X } from "lucide-react";
import {
	type CSSProperties,
	type FormEvent,
	type ReactNode,
	useEffect,
	useMemo,
	useState,
} from "react";
import { createPortal } from "react-dom";
import { AlbumArt } from "#/components/album-art.tsx";
import { ExportNameField } from "#/components/export-name-field.tsx";
import {
	type HeaderMenuEntry,
	type HeaderMenuItem,
	shownEntries,
} from "#/components/header-menu.tsx";
import { type HeaderAction, type HeaderMenuRows, HeaderTools } from "#/components/header-tools.tsx";
import { PlaySongs } from "#/components/phone/play-songs.tsx";
import { Button } from "#/components/ui/button.tsx";
import { Input } from "#/components/ui/input.tsx";
import { Disc } from "#/components/vinyl/disc.tsx";
import { usePhoneNav } from "#/context/phone-nav.ts";
import { groupAlbums } from "#/lib/albums.ts";
import type { Track } from "#/lib/api.ts";
import { askExportName, type ExportNameProp, exportNameMenuLabel } from "#/lib/export-name.ts";
import { NAV_TITLE_LINE } from "#/lib/nav-title-line.ts";
import { usePageEdit } from "#/lib/page-edit.ts";
import { HEADER_START } from "#/lib/page-layout.ts";
import type { SheetEntry } from "#/lib/phone-menu.ts";
import { askName, nonBlankName } from "#/lib/phone-name.ts";
import { parseTagLeaf } from "#/lib/tag-tree.ts";
import { typeScale } from "#/lib/type-scale.ts";
import { usePhoneLayout } from "#/lib/use-phone-layout.ts";
import { cn } from "#/lib/utils.ts";
import { type RecordLabel, TONE_COLOR } from "#/lib/vinyl.ts";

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

/** Cut short where it does not fit. The padding keeps the tails of g, y and p, which the cut clips. */
const ONE_LINE_TITLE = "truncate pb-1.5 -mb-1.5";

/** The title, swapping for a text field while it is being renamed. */
function Title({
	title,
	display = title,
	editing,
	initial,
	onSubmit,
	onCancel,
}: {
	title: string;
	/** What the heading shows, when more than its words. */
	display?: ReactNode;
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
			<h1 className={cn(ONE_LINE_TITLE, typeScale.screenTitle)} data-hint={title}>
				{display}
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
		// The heading's own height, type and place, so the page under it stays where it is.
		<form onSubmit={submit} className="-my-0.5 -ml-2.5 flex items-center gap-1.5">
			<Input
				autoFocus
				value={text}
				onChange={(e) => setText(e.target.value)}
				onKeyDown={(e) => e.key === "Escape" && onCancel()}
				aria-label="Name"
				className={cn("h-7.5 w-80 px-[calc(0.625rem-1px)] md:text-2xl", typeScale.screenTitle)}
			/>
			<Button
				type="submit"
				size="icon-sm"
				variant="outline"
				className="fold-in"
				aria-label="Save name"
			>
				<Check />
			</Button>
			<Button
				type="button"
				size="icon-sm"
				variant="ghost"
				className="fold-in"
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
		<h1 className={cn(ONE_LINE_TITLE, size)} data-hint={hint ?? title}>
			{title}
		</h1>
	);
}

const VARIANTS = {
	/** A drawer or the split: the band bleeds over the panel's 1.25rem padding to its edges. */
	panel: {
		band: "-mx-5 -mt-5 border-hairline border-b px-5 pt-5",
		bottom: "pb-4",
		gap: "gap-4",
		title: "font-semibold text-lg tracking-tight",
		small: "text-xs",
	},
	/** Inside other content: no band, same layout. */
	plain: {
		band: "",
		bottom: "",
		gap: "gap-5",
		title: "font-semibold text-xl tracking-tight",
		small: "text-xs",
	},
} as const;

/** Whether a slot was given something to show. */
const shows = (node: ReactNode) => node !== undefined && node !== null && node !== false;

/** What the panel shows (an icon and its kind) on the left, the way out of it on the right. */
function KindLine({
	kind,
	close,
	size,
}: {
	kind: ReactNode;
	close: Close | undefined;
	size: string;
}) {
	return (
		<div
			className={cn(
				"flex items-center justify-between gap-3 text-muted-foreground [&_svg]:size-3.5",
				size,
			)}
		>
			<div className="flex min-w-0 flex-wrap items-center gap-1.5">{kind}</div>
			{close && (
				<Button variant="ghost" size="icon-sm" aria-label={close.label} onClick={close.onClose}>
					<X />
				</Button>
			)}
		</div>
	);
}

/** The panel's figures on their own line under the title. */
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

/** Holds the line of the figures while they are read, so the title does not move once they are. */
export function FiguresPending() {
	return <span aria-hidden="true">&nbsp;</span>;
}

/** The way out of what a panel's header is over. */
interface Close {
	/** Named for a screen reader. */
	label: string;
	onClose: () => void;
}

/**
 * The one header every page and panel has: cover or icon, its title, its figures under it, and on
 * the same row its one main action with everything else in the `⋯` beside it. Tabs, when there are
 * some, sit on its bottom edge. What searches, filters or sorts a list is no part of a header: it
 * goes over the list, in a `ListBar`.
 */
export function PageHeader({
	art = null,
	kind,
	close,
	title,
	titleHint,
	titleIcon,
	subtitle,
	meta,
	action,
	menu,
	tabs,
	record = "cut",
	variant = "page",
}: {
	/** A cover or brand at the start; app pages have none. */
	art?: ReactNode;
	/**
	 * Where this is, before the title: a crumb that moves between siblings, or a tag's parents.
	 * Words that only say what kind of page it is belong nowhere: the sidebar already says it.
	 */
	kind?: ReactNode;
	/** Closes what the header is over (panels only). */
	close?: Close | undefined;
	/** The title, or a field while it is being renamed. */
	title: ReactNode;
	/** Hover text for a plain title, e.g. where it is on disk. */
	titleHint?: string | undefined;
	/** Right before the title, centred on its line, such as a tag's icon (page headers only). */
	titleIcon?: ReactNode;
	/** A line under the title, e.g. the artist (panels only). */
	subtitle?: ReactNode;
	/** Figures under the title: counts, sizes, who has it, whether it is off. */
	meta?: ReactNode;
	/** What someone comes to the page to do; none for a page with nothing to do. */
	action?: HeaderAction | undefined;
	/** Everything else the page can do, in its `⋯`. */
	menu?: HeaderMenuRows | undefined;
	/** Tabs along the bottom edge. */
	tabs?: ReactNode;
	/** The label of the record in the corner: what the page is (page headers only). */
	record?: RecordLabel | undefined;
	/** `page` is a screen's header; the others are a panel's. */
	variant?: "page" | keyof typeof VARIANTS;
}) {
	const phone = usePhoneLayout();
	if (variant === "page") {
		const Header = phone ? PhoneHeader : SleeveHeader;
		return (
			<Header
				art={art}
				kind={kind}
				title={<HeaderTitle title={title} hint={titleHint} size={typeScale.screenTitle} />}
				titleIcon={titleIcon}
				meta={meta}
				action={action}
				menu={menu}
				tabs={tabs}
				record={record}
			/>
		);
	}
	const v = VARIANTS[variant];
	const hasTabs = shows(tabs);
	const hasTop = kind !== undefined || close !== undefined;
	return (
		<header className={cn("shrink-0", v.band, hasTabs ? "pb-0" : v.bottom)}>
			{/* The title lines up with the top of the art; the buttons sit on the title's line, right. */}
			<div className={cn("flex items-start", v.gap, hasTabs && v.bottom)}>
				{art}
				<div className="min-w-0 flex-1 space-y-1">
					{hasTop && <KindLine kind={kind} close={close} size={v.small} />}
					{/* The buttons drop under the title once the two no longer fit side by side. */}
					<div className="flex flex-wrap items-start gap-x-3 gap-y-2">
						<div className="min-w-0 flex-1 basis-40">
							<HeaderTitle title={title} hint={titleHint} size={v.title} />
						</div>
						<div className="mt-0.5 empty:hidden">
							<HeaderTools action={action} menu={menu} size="sm" iconAlone />
						</div>
					</div>
					{subtitle !== undefined && (
						<div className="truncate text-muted-foreground text-sm">{subtitle}</div>
					)}
					<MetaLine meta={meta} size={v.small} />
				</div>
			</div>
			<div className="-mb-px empty:hidden">{tabs}</div>
		</header>
	);
}

/** Between the pieces of a header's figures: a small dot in the accent. */
const META =
	"flex min-w-0 items-center gap-x-2.5 truncate font-mono text-[0.71875rem] text-muted-foreground tracking-[0.04em] tabular-nums [&>*+*]:before:mr-2.5 [&>*+*]:before:inline-block [&>*+*]:before:size-[5px] [&>*+*]:before:-translate-y-px [&>*+*]:before:rounded-full [&>*+*]:before:bg-primary [&>*+*]:before:align-middle";

/** On a phone, with room for a finger round what in the figures opens a page. */
const PHONE_META = "touch-line -ml-2 pl-2";

interface ScreenHeaderProps {
	art: ReactNode;
	kind: ReactNode;
	title: ReactNode;
	titleIcon: ReactNode;
	meta: ReactNode;
	action: HeaderAction | undefined;
	menu: HeaderMenuRows | undefined;
	tabs: ReactNode;
	record: RecordLabel;
}

/** The Sleeve header's title: a mark, a crumb, the name. */
function SleeveTitle({
	art,
	kind,
	titleIcon,
	title,
}: Pick<ScreenHeaderProps, "art" | "kind" | "titleIcon" | "title">) {
	return (
		<div className="flex min-w-0 items-baseline gap-3">
			{shows(art) && <span className="-my-1 flex shrink-0 self-center">{art}</span>}
			{shows(kind) && (
				<span className="-my-1 flex shrink-0 items-center gap-1.5 self-center text-muted-foreground text-sm sm:@max-[26rem]/main:hidden [&_svg]:size-3.5">
					{kind}
					<ChevronRight aria-hidden="true" className="text-muted-foreground/50" />
				</span>
			)}
			{shows(titleIcon) && (
				<span className="-my-1 flex shrink-0 self-center empty:hidden">{titleIcon}</span>
			)}
			<div className="min-w-12 shrink [&>h1]:truncate">{title}</div>
		</div>
	);
}

/**
 * A screen's header, the same on every page ("Sleeve"): the title in the wordmark's type over its
 * figures in the mono face, split by small dots, and at the right of the same row its buttons; the
 * tabs, with their counts, on a row of their own where there are some. The row is as tall with
 * figures as without, so wells start at two heights: under tabs and under none. A record peeks out
 * of the top right corner, its label in a tone that says what the page is (`record`). It sits on
 * the screen's frame above the well, so it never scrolls away.
 */
function SleeveHeader({
	art,
	kind,
	title,
	titleIcon,
	meta,
	action,
	menu,
	tabs,
	record,
}: ScreenHeaderProps) {
	return (
		<header
			className={cn(
				"relative shrink-0 pt-3 pr-2 pl-4 max-sm:px-4 max-sm:pt-4 sm:-mx-bezel",
				HEADER_START,
				!shows(tabs) && "pb-3",
			)}
		>
			{/* Clear of the record in the corner. */}
			<div className="flex h-[2.875rem] items-center gap-4 pr-[5.5rem] sm:@max-[26rem]/main:pr-1">
				<div className="min-w-0 flex-1">
					<SleeveTitle art={art} kind={kind} titleIcon={titleIcon} title={title} />
					{shows(meta) && <div className={cn(META, "mt-1 h-[1.125rem]")}>{meta}</div>}
				</div>
				<HeaderTools action={action} menu={menu} />
			</div>
			{shows(tabs) && <div className="mt-1.5">{tabs}</div>}
			<div className="pointer-events-none absolute inset-0 overflow-hidden">
				<Disc
					label={record}
					className="absolute -top-[3.125rem] -right-[1.875rem] w-[7.375rem] sm:@max-[26rem]/main:hidden max-sm:-top-[3.5rem] max-sm:w-24"
				/>
			</div>
		</header>
	);
}

/**
 * A page's tabs on a phone, as an iPhone's segmented control: the words on a faint track, the
 * chosen one on a raised pill that slides between them. Restyles the app's one tab row
 * (`Segmented`) from outside, so its keys and counts stay as they are.
 */
export const PHONE_SEGMENTS = cn(
	"[&_[data-slot=tabs-list]]:m-0 [&_[data-slot=tabs-list]]:gap-0 [&_[data-slot=tabs-list]]:rounded-[0.5625rem] [&_[data-slot=tabs-list]]:bg-foreground/[0.06] [&_[data-slot=tabs-list]]:p-0.5 [&_[data-slot=tabs-list]]:shadow-none",
	// More than fit go on to the next line: nothing is off the screen's side.
	"[&_[data-slot=tabs-list]]:flex-wrap [&_[data-slot=tabs-list]]:gap-y-1.5 [&_[data-slot=tabs-list]]:overflow-visible",
	// Each tab takes an equal share of its line.
	"[&_[data-slot=tabs-tab]]:relative [&_[data-slot=tabs-tab]]:z-10 [&_[data-slot=tabs-tab]]:flex-[1_0_auto] [&_[data-slot=tabs-tab]]:justify-center [&_[data-slot=tabs-tab]]:px-3 [&_[data-slot=tabs-tab]]:py-2.5 [&_[data-slot=tabs-tab]]:text-[0.8125rem] [&_[data-slot=tabs-tab][data-selected]]:font-semibold",
	// With the track's edge, 44 points to touch.
	"[&_[data-slot=tabs-tab]]:min-w-11 [&_[data-slot=tabs-tab]]:after:absolute [&_[data-slot=tabs-tab]]:after:inset-x-0 [&_[data-slot=tabs-tab]]:after:-inset-y-0.5",
	// The words always: the icons that stand in for them on a narrow desktop page say less.
	"[&_[data-slot=tabs-tab]>span]:not-sr-only [&_[data-slot=tabs-tab]>span]:whitespace-nowrap [&_[data-slot=tabs-tab]>span:has(>svg)]:hidden",
	"[&_[data-slot=tabs-indicator]]:top-0 [&_[data-slot=tabs-indicator]]:bottom-auto [&_[data-slot=tabs-indicator]]:h-(--active-tab-height) [&_[data-slot=tabs-indicator]]:translate-y-(--active-tab-top) [&_[data-slot=tabs-indicator]]:rounded-[0.4375rem] [&_[data-slot=tabs-indicator]]:bg-well dark:[&_[data-slot=tabs-indicator]]:bg-foreground/25 [&_[data-slot=tabs-indicator]]:shadow-[0_1px_3px_oklch(0_0_0/12%),0_0_0_0.5px_oklch(0_0_0/8%)]",
);

type ToolsProps = Pick<ScreenHeaderProps, "action" | "menu">;

const playOf = (action: HeaderAction | undefined) =>
	action && "play" in action ? action.play : [];

/** Whether a phone's header has any button for the nav bar. */
const hasPhoneTools = ({ action, menu }: ToolsProps) =>
	action !== undefined || shownEntries(menu ?? []).length > 0;

/** A phone header's buttons, for the nav bar: Play, the main action and the `⋯`. */
function PhoneTools({ action, menu, record }: ToolsProps & Pick<ScreenHeaderProps, "record">) {
	const play = playOf(action);
	const tone = typeof record === "object" ? undefined : TONE_COLOR[record];
	return (
		// The records behind the bar's buttons take the page's tone.
		<span className="contents" style={{ "--disc-label": tone } as CSSProperties}>
			<PlaySongs tracks={play} />
			<HeaderTools
				action={play.length > 0 ? undefined : action}
				menu={menu}
				iconAlone
				joined={false}
			/>
		</span>
	);
}

/**
 * A screen's header on a phone, in an iPhone's shape: the large title in the wordmark's type on the
 * background, its figures under it in the mono face, the tabs as a segmented control, and the
 * record coming out of the screen's corner behind the nav bar. The main action and the `⋯` go to
 * that bar, as round buttons, but for Play, which ends the figures as in every phone's header of
 * songs; the bar takes the title once this one scrolls away.
 */
function PhoneHeader({
	art,
	kind,
	title,
	titleIcon,
	meta,
	action,
	menu,
	tabs,
	record,
}: ScreenHeaderProps) {
	const nav = usePhoneNav();
	const tools = <PhoneTools action={action} menu={menu} record={record} />;
	return (
		<header className="relative shrink-0 px-4 pt-0.5 pb-3">
			{nav?.tools ? createPortal(tools, nav.tools) : tools}
			{shows(kind) && (
				<div className="flex min-w-0 items-center gap-1.5 pr-24 pb-1 text-muted-foreground text-xs [&_svg]:size-3.5">
					{kind}
				</div>
			)}
			<div className={cn("flex min-w-0 items-center gap-2.5", NAV_TITLE_LINE)}>
				{shows(art) && <span className="flex shrink-0">{art}</span>}
				{shows(titleIcon) && <span className="flex shrink-0">{titleIcon}</span>}
				<div className="min-w-0 [&_h1]:line-clamp-2 [&_h1]:mb-0 [&_h1]:py-0.5 [&_h1]:text-balance [&_h1]:break-words [&_h1]:whitespace-normal [&_h1:has(button)]:relative [&_h1:has(button)]:z-1 [&_h1:has(button)]:-mt-1 [&_h1:has(button)]:-mb-1.5 [&_h1:has(button)]:pt-1.5 [&_h1:has(button)]:pb-2 [&_h1]:text-2xl [&_h1]:leading-[1.25]">
					{title}
				</div>
			</div>
			{shows(meta) && (
				<div className="pt-3.5 pb-0.5">
					<div className={cn(META, PHONE_META)}>{meta}</div>
				</div>
			)}
			{shows(tabs) && <div className={cn("mt-3", PHONE_SEGMENTS)}>{tabs}</div>}
			{/* A screen with no buttons keeps a record of its own in the corner. */}
			{!hasPhoneTools({ action, menu }) && (
				<Disc label={record} className="absolute -top-6 -right-[1.375rem] w-24" />
			)}
		</header>
	);
}

interface CollectionProps {
	/** Where this is, e.g. a tag's parents; none for a playlist. */
	kind?: ReactNode;
	/** What it is, as a question about it names it. */
	what: "playlist" | "smart playlist" | "tag";
	title: string;
	/**
	 * What the heading shows, when more than its words: a smart playlist's name with its tags'
	 * icons, pressed to choose how it is named.
	 */
	display?: ReactNode;
	/** Text the rename field starts with; defaults to the title. */
	renameFrom?: string;
	meta: ReactNode;
	/** Its songs as the page shows them, which Play plays. */
	tracks: readonly Track[];
	/** None for a playlist a "Group by" folder works out, which cannot be renamed or deleted. */
	onRename?: ((name: string) => void) | undefined;
	onDelete?: (() => void) | undefined;
	/** More ⋯ rows, between Rename and Delete. */
	menuExtra?: readonly HeaderMenuEntry[];
	/** All the ⋯ rows, in place of Rename, the export name, `menuExtra` and Delete. */
	menu?: readonly HeaderMenuEntry[] | undefined;
	/** All the ⋯ rows on a phone: those holding it in a list gives, and the page's own. */
	phoneMenu?: readonly SheetEntry[] | undefined;
	/** Starts choosing its songs, first in a phone's `⋯` (`useChooseSongsEntry`). */
	choose?: HeaderMenuEntry;
	/** Before the title, such as a tag's icon. */
	titleIcon?: ReactNode;
	/** The name it is exported as onto drives and servers, set from ⋯. */
	exportName?: ExportNameProp | undefined;
}

/** The ⋯ rows of a page that gives no list of its own. */
function ownEntries({
	rename,
	exportName,
	extra,
	onDelete,
}: {
	rename: Pick<HeaderMenuItem, "onSelect" | "disabled"> | undefined;
	exportName: Pick<HeaderMenuItem, "label" | "onSelect" | "disabled"> | undefined;
	extra: readonly HeaderMenuEntry[];
	onDelete: (() => void) | undefined;
}): HeaderMenuEntry[] {
	return [
		rename && { label: "Rename", icon: <Pencil />, ...rename },
		exportName && { icon: <FileOutput />, ...exportName },
		"separator",
		...extra,
		"separator",
		onDelete && { label: "Delete…", icon: <Trash2 />, onSelect: onDelete, destructive: true },
	];
}

/** Header of a playlist or tag page: covers, name, figures, Play, and Rename / Delete under ⋯. */
export function CollectionHeader({
	what,
	kind,
	title,
	display,
	renameFrom,
	meta,
	tracks,
	onRename,
	onDelete,
	menuExtra = [],
	menu,
	phoneMenu,
	choose,
	titleIcon,
	exportName,
}: CollectionProps) {
	const phone = usePhoneLayout();
	const [editing, setEditing] = useState(false);
	const [editingExport, setEditingExport] = useState(false);
	const editExportName = () =>
		phone && exportName ? askExportName(exportName) : setEditingExport(true);
	usePageEdit(exportName?.item ?? null, "export-name", editExportName);
	const startRename = () =>
		phone && onRename
			? askName({
					title: `Rename ${what}`,
					initial: renameFrom ?? title,
					parse: what === "tag" ? parseTagLeaf : nonBlankName,
					onName: onRename,
				})
			: setEditing(true);
	usePageEdit(exportName?.item ?? null, "rename", startRename);
	// The record in the corner wears the first album's cover as its label.
	const cover = useMemo(() => groupAlbums(tracks)[0]?.coverTrackId, [tracks]);
	const own = ownEntries({
		rename: onRename && { onSelect: startRename, disabled: editing },
		exportName: exportName && {
			label: exportNameMenuLabel(exportName.value),
			onSelect: editExportName,
			disabled: editingExport,
		},
		extra: menuExtra,
		onDelete,
	});
	return (
		<PageHeader
			record={cover === undefined ? "blank" : { cover }}
			kind={kind}
			title={
				<Title
					title={title}
					display={display}
					editing={editing}
					initial={renameFrom ?? title}
					onSubmit={(name) => {
						setEditing(false);
						onRename?.(name);
					}}
					onCancel={() => setEditing(false)}
				/>
			}
			titleIcon={titleIcon}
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
							onEdit={editExportName}
							onDone={() => setEditingExport(false)}
							onSave={exportName.onSave}
						/>
					</>
				)
			}
			action={{ play: tracks }}
			menu={
				phone && phoneMenu
					? [choose, "separator", ...phoneMenu]
					: [phone && choose, "separator", ...(menu ?? own)]
			}
		/>
	);
}
