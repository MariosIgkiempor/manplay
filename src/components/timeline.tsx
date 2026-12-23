import { ChevronRight, Disc3 } from "lucide-react";
import { type CSSProperties, type ReactNode, useState } from "react";
import { Change, OpMark } from "#/components/change.tsx";
import { ROW_ICON } from "#/components/item-icon.tsx";
import { type MenuEntry, RowMenu } from "#/components/menu.tsx";
import { Group } from "#/components/screen.tsx";
import { Song } from "#/components/song.tsx";
import { TagName } from "#/components/tag-icon.tsx";
import { Fold, useFold } from "#/components/ui/fold.tsx";
import { When } from "#/components/when.tsx";
import { useDetailNav } from "#/context/detail-context.ts";
import type { CopyMarker } from "#/lib/duplicates.ts";
import { countOf, formatBytes } from "#/lib/format.ts";
import { LIST_EDGE } from "#/lib/list-edge-motion.ts";
import { LIST_GROUP } from "#/lib/list-motion.ts";
import type { ChangeRow, RowItemKind, Subject } from "#/lib/moments.ts";
import { listNames } from "#/lib/names.ts";
import { OPS, type OpCount } from "#/lib/ops.ts";
import { PAGE_SIDES, ROWS } from "#/lib/page-layout.ts";
import { pathParts } from "#/lib/path-parts.ts";
import { type SongLike, songFacts } from "#/lib/song-facts.ts";
import { cn } from "#/lib/utils.ts";

/**
 * What happened, or will: days of moments, each a head and its rows. A moment is a sync, a sitting
 * of edits or a run of files; a row is one song, item or file with what changed about it. Every
 * page draws them with these parts, so a change reads the same wherever it is shown:
 *
 * ```tsx
 * <Timeline.Day label={day.label}>
 *   <Timeline.Moment>
 *     <Timeline.Head who={<RouteName route={route} />} actions={undo}>
 *       <When at={at} />
 *       <Timeline.Counts counts={counts} />
 *     </Timeline.Head>
 *     <Timeline.Rows rows={rows} />
 *   </Timeline.Moment>
 * </Timeline.Day>
 * ```
 */
export function Timeline({ children }: { children: ReactNode }) {
	return (
		<div {...LIST_EDGE} className={ROWS}>
			{children}
		</div>
	);
}

/** A day's moments: the day beside them, or over them where there is no room; times say the time of day. */
function TimelineDay({ label, children }: { label: string; children: ReactNode }) {
	return (
		<Group title={label}>
			<When.InDay>{children}</When.InDay>
		</Group>
	);
}

/** One moment: its head, then its rows and anything said under them. */
function TimelineMoment({
	className,
	children,
}: {
	className?: string | undefined;
	children: ReactNode;
}) {
	return (
		<article className={cn(PAGE_SIDES, "@container/moment py-2.5", className)}>{children}</article>
	);
}

/** A moment that opens and closes when its head is pressed. */
interface HeadPress {
	open: boolean;
	onToggle: () => void;
}

/**
 * The head of a moment: where its changes came from and went to, then `children` (when, how
 * many), quieter, and at its end what can be done about it. With `press` it opens the rows.
 */
function TimelineHead({
	who,
	actions,
	press,
	children,
}: {
	who: ReactNode;
	actions?: ReactNode;
	press?: HeadPress | undefined;
	children?: ReactNode;
}) {
	const says = (
		<span className="flex min-w-0 flex-col gap-x-2 @lg/moment:flex-row @lg/moment:flex-wrap @lg/moment:items-center">
			<span className="min-w-0 max-w-full text-sm">{who}</span>
			<span className="flex flex-wrap items-center gap-x-2.5 pl-5 @lg/moment:pl-0">{children}</span>
		</span>
	);
	return (
		<header className="flex min-h-7 items-center gap-2">
			{press === undefined ? (
				<div className="min-w-0 flex-1">{says}</div>
			) : (
				<button
					type="button"
					aria-expanded={press.open}
					onClick={press.onToggle}
					className="touch-line -mx-1 flex min-w-0 flex-1 items-center gap-2 rounded-md px-1 py-0.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring/60"
				>
					<Chevron open={press.open} />
					{says}
				</button>
			)}
			{actions && <div className="flex shrink-0 items-center gap-1">{actions}</div>}
		</header>
	);
}

function Chevron({ open, className }: { open: boolean; className?: string }) {
	return (
		<ChevronRight
			aria-hidden="true"
			className={cn(
				"size-3.5 shrink-0 text-muted-foreground transition-transform motion-reduce:transition-none",
				open && "rotate-90",
				className,
			)}
		/>
	);
}

/** What a moment did, a count for each op. */
function TimelineCounts({ counts }: { counts: readonly OpCount[] }) {
	return (
		<span className="inline-flex flex-wrap gap-x-2.5 text-xs">
			{counts.map((count) => (
				<Change.Count key={count.op} {...count}>
					{/* Its sign is a dot, which says nothing on its own. */}
					{count.op === "skip" ? "skipped" : undefined}
				</Change.Count>
			))}
		</span>
	);
}

/** What several subjects of one kind are called: one, then many. */
const NOUN: Record<
	RowItemKind | Exclude<Subject["kind"], "item" | "alike">,
	readonly [one: string, many: string]
> = {
	song: ["song", "songs"],
	file: ["file", "files"],
	album: ["album", "albums"],
	tag: ["tag", "tags"],
	playlist: ["playlist", "playlists"],
	smart_playlist: ["smart playlist", "smart playlists"],
	smart_folder: ["folder", "folders"],
	metadata: ["metadata list", "metadata lists"],
	library_setting: ["setting", "settings"],
	ignored_paths: ["path", "paths"],
	analysis: ["analysis", "analyses"],
	cues: ["cue", "cues"],
	song_tags: ["file", "files"],
	covers: ["cover", "covers"],
	songs_added: ["song", "songs"],
	files: ["file", "files"],
	other: ["change", "changes"],
};

/** The square before a subject's name, a cover or a mark, so names line up under each other. */
const MARK =
	"grid size-7 shrink-0 place-items-center text-muted-foreground [&_svg]:size-[0.9375rem]";

function SongSubject({ song }: { song: SongLike }) {
	const go = useDetailNav();
	const { trackId } = songFacts(song);
	return (
		<Song song={song}>
			<Song.Cover size="sm" />
			<Song.Names className="leading-4">
				{trackId === null ? (
					<Song.Title className="leading-4" />
				) : (
					<button
						type="button"
						className="touch-line block max-w-full text-left hover:underline"
						onClick={() => go({ kind: "song", trackId })}
					>
						<Song.Title className="font-medium leading-4" />
					</button>
				)}
				<Song.Artist className="leading-4" />
			</Song.Names>
		</Song>
	);
}

function ItemSubject({ itemKind, name }: Extract<Subject, { kind: "item" }>) {
	return (
		<>
			<span aria-hidden="true" className={MARK}>
				{ROW_ICON[itemKind]}
			</span>
			{name === null ? (
				<span className="min-w-0 truncate text-muted-foreground text-sm">
					Deleted {NOUN[itemKind][0]}
				</span>
			) : itemKind === "tag" ? (
				<TagName name={name} section="history" className="font-medium text-sm" />
			) : (
				<span className="min-w-0 truncate font-medium text-sm" data-hint={name}>
					{name}
				</span>
			)}
		</>
	);
}

/**
 * A file's name with the part that gives it away as a copy (` (1)`, ` - Copy`) struck. A long name
 * gives way before that part does: it is the reason the file goes.
 */
function CopySubject({ name, marker, hint }: { name: string; marker: CopyMarker; hint: string }) {
	const end = marker.start + marker.text.length;
	return (
		<span className="flex min-w-0 font-medium text-sm" data-hint={hint}>
			<span className="truncate">{name.slice(0, marker.start)}</span>
			<span className="shrink-0 whitespace-pre">
				<del className="text-destructive decoration-destructive/60">
					{name.slice(marker.start, end)}
				</del>
				<span className="font-normal text-muted-foreground">{name.slice(end)}</span>
			</span>
		</span>
	);
}

/** A file's name, its ending muted; the whole path on hover, as the row's folder is told beside it. */
function FileSubject({
	path,
	marker,
	tickId,
}: Extract<Subject, { kind: "file" }> & { tickId: string | undefined }) {
	const { name, ext } = pathParts(path.at(-1) ?? "");
	if (marker != null) {
		return <CopySubject name={path.at(-1) ?? ""} marker={marker} hint={path.join("/")} />;
	}
	const Name = tickId === undefined ? "span" : "label";
	return (
		<Name
			{...(tickId !== undefined && { htmlFor: tickId })}
			className={cn(
				"min-w-0 truncate font-medium text-sm",
				// A finger ticks the row anywhere, not just on its name.
				tickId !== undefined && "pointer-coarse:after:absolute pointer-coarse:after:inset-0",
			)}
			data-hint={path.join("/")}
		>
			{name}
			<span className="font-normal text-muted-foreground">{ext}</span>
		</Name>
	);
}

function AlbumSubject({ title, artist }: Extract<Subject, { kind: "album" }>) {
	return (
		<>
			<span aria-hidden="true" className={MARK}>
				<Disc3 />
			</span>
			<span className="min-w-0 leading-4">
				<span className="block truncate font-medium text-sm leading-4" data-hint={title}>
					{title}
				</span>
				{artist !== "" && (
					<span className="block truncate text-muted-foreground text-xs leading-4">
						{listNames(artist)}
					</span>
				)}
			</span>
		</>
	);
}

/** What alike subjects are, the first standing for them: a stack of covers, or their mark. */
function AlikeMark({ first }: { first: Subject | undefined }) {
	if (first?.kind === "song") {
		return (
			<Song song={first.song}>
				<Song.Cover
					size="sm"
					box="shadow-[3px_-3px_0_-1px_var(--well),3px_-3px_0_0_var(--muted-foreground)]"
				/>
			</Song>
		);
	}
	return first?.kind === "item" ? (
		<span aria-hidden="true" className={MARK}>
			{ROW_ICON[first.itemKind]}
		</span>
	) : null;
}

function alikeCount(rows: readonly ChangeRow[]): string {
	const first = rows[0]?.subject;
	const kind = first?.kind === "item" ? first.itemKind : first?.kind;
	const [one, many] = NOUN[kind === undefined || kind === "alike" ? "other" : kind];
	return countOf(rows.length, one, many);
}

/** The subjects of a row of alike ones, once it is opened, listed right under it. */
const ALIKE_PAGE = 50;

function AlikeSubjects({ rows }: { rows: readonly ChangeRow[] }) {
	const fold = useFold(rows, { first: ALIKE_PAGE, page: ALIKE_PAGE });
	return (
		<ul className="fold-in col-span-full grid gap-x-5 gap-y-1 pt-1 pl-6 @lg/rows:grid-cols-2">
			{fold.items.map((row) => (
				<li key={row.key} className="flex min-h-7 min-w-0 items-center gap-2.5">
					<RowSubject subject={row.subject} />
				</li>
			))}
			{fold.hidden > 0 && (
				<li className="col-span-full">
					<Fold.More fold={fold} />
				</li>
			)}
		</ul>
	);
}

function RowSubject({ subject, tickId }: { subject: Subject; tickId?: string | undefined }) {
	switch (subject.kind) {
		case "song":
			return <SongSubject song={subject.song} />;
		case "item":
			return <ItemSubject {...subject} />;
		case "file":
			return <FileSubject {...subject} tickId={tickId} />;
		case "album":
			return <AlbumSubject {...subject} />;
		case "alike":
			return null;
	}
}

/** Several alike subjects as one, opened in place to say which. */
function AlikeSubject({ rows, press }: { rows: readonly ChangeRow[]; press: HeadPress }) {
	return (
		<button
			type="button"
			aria-expanded={press.open}
			onClick={press.onToggle}
			className="touch-line flex min-w-0 items-center gap-2.5 rounded-md text-left font-medium text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring/60"
		>
			<AlikeMark first={rows[0]?.subject} />
			<span className="flex items-center gap-1">
				{alikeCount(rows)}
				<Chevron open={press.open} className="size-3" />
			</span>
		</button>
	);
}

/**
 * The columns every row of every page shares, so marks, names, fields and values each start at one
 * place down the whole list. Where a row is too narrow for them, what changed goes under the name.
 */
const COLUMNS = {
	plain: {
		row: "grid-cols-[0.875rem_minmax(0,1fr)_auto] @lg/rows:grid-cols-[0.875rem_minmax(0,13rem)_minmax(0,1fr)_auto] @2xl/rows:grid-cols-[0.875rem_minmax(0,15rem)_minmax(0,1fr)_auto]",
		under: "col-start-2",
	},
	ticked: {
		row: "grid-cols-[1rem_0.875rem_minmax(0,1fr)_auto] @lg/rows:grid-cols-[1rem_0.875rem_minmax(0,13rem)_minmax(0,1fr)_auto] @2xl/rows:grid-cols-[1rem_0.875rem_minmax(0,15rem)_minmax(0,1fr)_auto]",
		under: "col-start-3",
	},
} as const;

/** One subject and what changed about it: its mark, its name, then each change on a line. */
function TimelineRow({
	row,
	tick,
	tickId,
	off = false,
	why,
	menu,
	aside,
	className,
	style,
	children,
}: {
	row: ChangeRow;
	/** In a plan, the row's tick; null keeps its column free. */
	tick?: ReactNode;
	/** The tick's id, for a file's name to press it too. */
	tickId?: string | undefined;
	/** In a plan, it is left out: all but its tick is quiet. */
	off?: boolean;
	/** Why this is done to it, on hovering its mark. */
	why?: string | undefined;
	/** What a right-click, or a hold on a phone, offers. */
	menu?: { label: string; items: readonly MenuEntry[] };
	/** At the row's end: a size, a restore, an answer. */
	aside?: ReactNode;
	className?: string | undefined;
	/** Its indent, in a list with levels. */
	style?: CSSProperties | undefined;
	/** More lines under the changes (`Change.Field`), such as a choice. */
	children?: ReactNode;
}) {
	const [open, setOpen] = useState(false);
	const { subject, details, op, size } = row;
	const columns = tick === undefined ? COLUMNS.plain : COLUMNS.ticked;
	const look = {
		className: cn(
			"group/item relative grid items-start gap-x-2.5 py-1.5 @lg/rows:py-0.75",
			columns.row,
			// How tall the first line is, which the mark, the name and the first change share.
			subject.kind === "file" ? "[--line:1.5rem]" : "[--line:1.75rem]",
			off && "left-out",
			className,
		),
		style,
	};
	const parts = (
		<>
			{tick !== undefined && (
				<span data-tick className="flex h-(--line) items-center">
					{tick}
				</span>
			)}
			<span className="grid h-(--line) items-center" data-hint={why}>
				<OpMark op={op} />
			</span>
			<span className="sr-only">{OPS[op].word}</span>
			<span className="flex min-h-(--line) min-w-0 items-center gap-2.5">
				{subject.kind === "alike" ? (
					<AlikeSubject rows={subject.rows} press={{ open, onToggle: () => setOpen(!open) }} />
				) : (
					<RowSubject subject={subject} tickId={tickId} />
				)}
			</span>
			<Change.Details
				details={details}
				className={cn(
					"row-start-2 pt-0.5 @lg/rows:col-start-auto @lg/rows:row-start-auto @lg/rows:pt-[calc((var(--line)-1.25rem)/2)] @lg/rows:pl-0",
					columns.under,
					"col-end-[-1] @lg/rows:col-end-auto",
					subject.kind !== "file" && "pl-9.5",
				)}
			>
				{children}
			</Change.Details>
			<span className="flex min-h-(--line) items-center justify-end gap-1 text-muted-foreground text-xs tabular-nums empty:hidden">
				{size !== undefined && formatBytes(size)}
				{aside}
			</span>
			{open && subject.kind === "alike" && <AlikeSubjects rows={subject.rows} />}
		</>
	);
	return menu === undefined ? (
		<li {...look}>{parts}</li>
	) : (
		<RowMenu {...menu} render={<li {...look} />}>
			{parts}
		</RowMenu>
	);
}

/** The list rows sit in: how wide it is decides how each row is laid out. */
function TimelineList({ className, children }: { className?: string; children: ReactNode }) {
	return (
		<ul {...LIST_GROUP} className={cn("@container/rows pt-1", className)}>
			{children}
		</ul>
	);
}

/** A moment shows this many rows; past it, the first few and a press for the rest. */
const ROWS_SHOWN = { most: 8, first: 6 };
/** Each press shows this many more: a run can hold thousands of files. */
const ROWS_PAGE = 100;

/** A moment's rows, folded past the first few. `children` draw a row with parts of the page's own. */
function TimelineRows({
	rows,
	fold: { most, first } = ROWS_SHOWN,
	className,
	children = (row) => <TimelineRow key={row.key} row={row} />,
}: {
	rows: readonly ChangeRow[];
	/** For a list opened on its own, which can start longer. */
	fold?: { most: number; first: number };
	className?: string;
	children?: (row: ChangeRow) => ReactNode;
}) {
	const fold = useFold(rows, { first: rows.length > most ? first : most, page: ROWS_PAGE });
	return (
		<TimelineList {...(className !== undefined && { className })}>
			{fold.items.map(children)}
			{fold.hidden > 0 && (
				<li className="pl-6">
					<Fold.More fold={fold} />
				</li>
			)}
		</TimelineList>
	);
}

Timeline.Day = TimelineDay;
Timeline.Moment = TimelineMoment;
Timeline.Head = TimelineHead;
Timeline.Counts = TimelineCounts;
Timeline.List = TimelineList;
Timeline.Rows = TimelineRows;
Timeline.Row = TimelineRow;
