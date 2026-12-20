import { Database, FileAudio, ListMusic, Pencil, Settings2, Sparkles, Tag } from "lucide-react";
import { type ReactNode, useState } from "react";
import { TONE } from "#/components/diff-view.tsx";
import { LoadMore } from "#/components/load-more.tsx";
import { EventsPlaceholder, Loaded } from "#/components/loaded.tsx";
import { EmptyState, ErrorState, LoadingLine } from "#/components/page.tsx";
import { Group } from "#/components/screen.tsx";
import { MoveLine } from "#/components/sync-review-item.tsx";
import { FieldDiffs } from "#/components/tag-diff.tsx";
import { Button } from "#/components/ui/button.tsx";
import { useDetailNav } from "#/context/detail-context.ts";
import type { EditHistoryEntry, EditHistoryQuery } from "#/lib/api.ts";
import { timeAgo, timeInDay } from "#/lib/format.ts";
import {
	blockEdits,
	changesOf,
	describeEdit,
	describeInBlock,
	type EditBlock,
	type EditDescription,
	type EditGroup,
	type EditTone,
	groupByDay,
	groupEdits,
	type ItemBlock,
	type SongsRun,
} from "#/lib/library-history.ts";
import { LIST_EDGE } from "#/lib/list-edge-motion.ts";
import { PAGE_SIDES, ROWS } from "#/lib/page-layout.ts";
import { useEditHistory } from "#/lib/queries.ts";
import { usePhoneLayout } from "#/lib/use-phone-layout.ts";
import { cn } from "#/lib/utils.ts";

/** Songs or tags a moment shows before "Show N more". */
const BLOCKS_SHOWN = 6;
/** Edits a moment on a song's card shows before "Show N more". */
const LINES_SHOWN = 8;
/** Song names a "Added 6 songs" line shows before "and N more". */
const SONGS_SHOWN = 5;

const ITEM_ICON: Record<ItemBlock["itemKind"], ReactNode> = {
	tag: <Tag />,
	playlist: <ListMusic />,
	smart_playlist: <Sparkles />,
	tag_custom: <Database />,
};

/**
 * Where the list is shown: the History page (by day, each moment by song and tag), a song's card
 * (every edit is about that song) or under one sync (one moment, its device already said).
 */
export type HistoryLayout = "page" | "song" | "sync";

/** When a moment was: under a day's heading, how long ago today or the time of day. */
function When({ at, layout }: { at: number; layout: HistoryLayout }) {
	return (
		<span
			className="text-muted-foreground text-xs tabular-nums"
			data-hint={new Date(at * 1000).toLocaleString()}
		>
			{layout === "page" ? timeInDay(at) : timeAgo(at)}
		</span>
	);
}

/** The edit's sign, as a sync's review marks its changes: + put in, − taken out, ~ changed. */
function ToneIcon({ tone }: { tone: EditTone }) {
	return (
		<span
			aria-hidden="true"
			className={cn("w-3 shrink-0 text-center font-semibold", TONE[tone].text)}
		>
			{TONE[tone].sign}
		</span>
	);
}

/** An edit said in words, with its sign. */
function EditLine({ said }: { said: EditDescription }) {
	return (
		<li className="flex items-baseline gap-2 text-sm">
			<ToneIcon tone={said.tone} />
			<span className="min-w-0">{said.label}</span>
		</li>
	);
}

/**
 * Edits to one song or tag as a sync's review shows changes: the values that changed as the review's
 * tag pills, file moves as its move lines, then what was done in words. `children` are more
 * lines in words (the songs put in a tag or playlist).
 */
function Changes({
	entries,
	describe,
	children,
}: {
	entries: readonly EditHistoryEntry[];
	describe: (entry: EditHistoryEntry) => EditDescription;
	children?: ReactNode;
}) {
	const { said, fields, moves } = changesOf(entries, describe);
	return (
		<div className="space-y-1.5">
			{fields.length > 0 && (
				<div className="pl-5">
					<FieldDiffs diffs={fields} />
				</div>
			)}
			{moves.map((move) => (
				<div key={move.key} className="flex items-baseline gap-2 pl-5 text-xs">
					<span className="shrink-0 text-muted-foreground">File</span>
					<MoveLine from={move.from} to={move.to} />
				</div>
			))}
			{(said.length > 0 || children) && (
				<ul className="space-y-0.5">
					{said.map(({ entry, said: words }) => (
						<EditLine key={entry.n} said={words} />
					))}
					{children}
				</ul>
			)}
		</div>
	);
}

/** A song's name that opens its card when pressed, while the library still has it. */
function SongName({
	name,
	trackId,
	className,
}: {
	name: string;
	trackId: number | null;
	className?: string;
}) {
	const go = useDetailNav();
	if (trackId === null) {
		return <span className={cn("text-muted-foreground", className)}>{name}</span>;
	}
	return (
		<button
			type="button"
			className={cn("text-left hover:underline", className)}
			onClick={() => go({ kind: "song", trackId })}
		>
			{name}
		</button>
	);
}

function songName(entry: EditHistoryEntry): string {
	return entry.song?.title ?? "A song no longer here";
}

/** "Added 6 songs", then which: the first few by name, the rest on request; one song by name. */
function SongsLine({ run }: { run: SongsRun }) {
	const [all, setAll] = useState(false);
	const [only] = run.songs;
	if (only !== undefined && run.songs.length === 1) {
		return (
			<li className="flex items-baseline gap-2 text-sm">
				<ToneIcon tone={run.tone} />
				<span className="min-w-0">
					{run.verb} <SongName name={songName(only)} trackId={only.song?.trackId ?? null} />
					{run.after !== "" && ` ${run.after}`}
				</span>
			</li>
		);
	}
	const shown = all ? run.songs : run.songs.slice(0, SONGS_SHOWN);
	const more = run.songs.length - shown.length;
	return (
		<li className="flex items-baseline gap-2 text-sm">
			<ToneIcon tone={run.tone} />
			<div className="min-w-0">
				<span>{run.label}</span>
				<p className="text-muted-foreground">
					{shown.map((entry, i) => (
						<span key={entry.n}>
							{i > 0 && ", "}
							<SongName
								name={songName(entry)}
								trackId={entry.song?.trackId ?? null}
								className="hover:text-foreground"
							/>
						</span>
					))}
					{more > 0 && (
						<>
							{" and "}
							<button
								type="button"
								className="text-primary hover:underline"
								onClick={() => setAll(true)}
							>
								{more.toLocaleString()} more
							</button>
						</>
					)}
				</p>
			</div>
		</li>
	);
}

/** A block not about a tag or playlist is a song's, or the library's own settings'. */
function songBlockIcon(block: Exclude<EditBlock, ItemBlock>): ReactNode {
	return block.edits[0]?.kind === "library_setting" ? <Settings2 /> : <FileAudio />;
}

/** One song or tag's edits in a moment, under its name. */
function Block({ block }: { block: EditBlock }) {
	const icon = block.kind === "item" ? ITEM_ICON[block.itemKind] : songBlockIcon(block);
	return (
		<div className="space-y-1">
			<div className="flex min-w-0 items-center gap-2 text-sm">
				<span aria-hidden="true" className="shrink-0 text-muted-foreground [&_svg]:size-3.5">
					{icon}
				</span>
				{block.kind === "song" ? (
					<SongName name={block.title} trackId={block.trackId} className="min-w-0 truncate" />
				) : (
					<span className="min-w-0 truncate">{block.title}</span>
				)}
			</div>
			<div className="pl-5.5">
				<Changes entries={block.edits} describe={describeInBlock}>
					{block.kind === "item" && block.songs.map((run) => <SongsLine key={run.key} run={run} />)}
				</Changes>
			</div>
		</div>
	);
}

/** Who made a moment's edits and when. */
function GroupHeading({ group, layout }: { group: EditGroup; layout: HistoryLayout }) {
	const count = group.entries.length;
	return (
		<div className="flex items-center gap-2 text-sm">
			<div className="min-w-0 flex-1 truncate">
				<span className="font-medium">{group.device.name}</span>{" "}
				{group.device.here && <span className="text-muted-foreground text-xs">(this device) </span>}
				<When at={group.at} layout={layout} />
			</div>
			<span className="shrink-0 text-muted-foreground text-xs tabular-nums">
				{count === 1 ? "1 edit" : `${count.toLocaleString()} edits`}
			</span>
		</div>
	);
}

/** "Show N more" under a moment cut short. */
function ShowMore({ more, onShow }: { more: number; onShow: () => void }) {
	return (
		<Button variant="ghost" size="xs" className="-ml-2" onClick={onShow}>
			Show {more.toLocaleString()} more
		</Button>
	);
}

/** A moment's edits by song and tag. */
function Blocks({ entries }: { entries: readonly EditHistoryEntry[] }) {
	const [all, setAll] = useState(false);
	const blocks = blockEdits(entries);
	const shown = all ? blocks : blocks.slice(0, BLOCKS_SHOWN);
	return (
		<>
			{shown.map((block) => (
				<Block key={block.key} block={block} />
			))}
			{blocks.length > shown.length && (
				<ShowMore more={blocks.length - shown.length} onShow={() => setAll(true)} />
			)}
		</>
	);
}

/** A moment on a song's card: each edit on its own line, all about that song. */
function Lines({ entries }: { entries: readonly EditHistoryEntry[] }) {
	const [all, setAll] = useState(false);
	const shown = all ? entries : entries.slice(0, LINES_SHOWN);
	return (
		<>
			<Changes entries={shown} describe={describeEdit} />
			{entries.length > shown.length && (
				<ShowMore more={entries.length - shown.length} onShow={() => setAll(true)} />
			)}
		</>
	);
}

function GroupRow({ group, layout }: { group: EditGroup; layout: HistoryLayout }) {
	return (
		<div className={cn("space-y-2 py-3", layout === "page" ? PAGE_SIDES : "px-4")}>
			<GroupHeading group={group} layout={layout} />
			{layout === "song" ? <Lines entries={group.entries} /> : <Blocks entries={group.entries} />}
		</div>
	);
}

function Groups({ groups, layout }: { groups: readonly EditGroup[]; layout: HistoryLayout }) {
	return (
		<div {...LIST_EDGE} className={ROWS}>
			{groups.map((group) => (
				<GroupRow key={group.key} group={group} layout={layout} />
			))}
		</div>
	);
}

function HistoryReading({
	history,
	layout,
}: {
	history: ReturnType<typeof useEditHistory>;
	layout: HistoryLayout;
}) {
	const phone = usePhoneLayout();
	return phone && layout === "page" ? (
		<Loaded queries={[history]} what="the history" phonePlaceholder={<EventsPlaceholder />}>
			{() => null}
		</Loaded>
	) : (
		<LoadingLine className={cn(layout === "page" && PAGE_SIDES, "py-3")}>
			Reading the history…
		</LoadingLine>
	);
}

/**
 * The edits `filter` picks, newest first, gathered into the moments they were made in; more load
 * as the list scrolls. `layout` says where it is shown.
 */
export function LibraryHistoryList({
	filter,
	layout,
	empty,
	filtered = false,
	limit,
}: {
	filter: Omit<EditHistoryQuery, "before" | "limit">;
	layout: HistoryLayout;
	empty: string;
	/** The person narrowed the list, so an empty one is a search that found nothing. */
	filtered?: boolean;
	/** Edits per page; the whole history pages on as it scrolls. */
	limit?: number;
}) {
	const history = useEditHistory(filter, limit);
	if (history.isError) {
		return (
			<ErrorState
				what="the history"
				error={String(history.error)}
				onRetry={() => void history.refetch()}
			/>
		);
	}
	if (!history.data) {
		return <HistoryReading history={history} layout={layout} />;
	}
	const entries = history.data.pages.flat();
	const groups = groupEdits(entries);
	if (groups.length === 0) {
		return (
			<EmptyState kind={filtered ? "search" : "empty"} icon={<Pencil />} title={empty}>
				{filtered
					? "Choose All devices and Every change to see every edit."
					: "Edits to tags, playlists, BPM, key and song tags show here for 90 days, with the device that made them."}
			</EmptyState>
		);
	}
	const more = (
		<LoadMore
			more={history.hasNextPage && !history.isFetchingNextPage}
			onMore={() => void history.fetchNextPage()}
		/>
	);
	if (layout === "sync") {
		// One sync is one moment from one device, which the sync's own row already names.
		return (
			<div className="space-y-2">
				<Blocks entries={entries} />
				{more}
			</div>
		);
	}
	if (layout === "song") {
		return (
			<>
				<Groups groups={groups} layout={layout} />
				{more}
			</>
		);
	}
	return (
		<>
			{groupByDay(groups).map((day) => (
				<Group key={day.key} title={day.label}>
					{day.groups.map((group) => (
						<GroupRow key={group.key} group={group} layout={layout} />
					))}
				</Group>
			))}
			{more}
		</>
	);
}
