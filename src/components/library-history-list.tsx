import { Database, FileAudio, Folder, Pencil, Settings2 } from "lucide-react";
import type { ReactNode } from "react";
import { Change } from "#/components/change.tsx";
import { ITEM_ICON } from "#/components/item-icon.tsx";
import { LoadMore } from "#/components/load-more.tsx";
import { EmptyState, ErrorState, LoadingLine } from "#/components/page.tsx";
import { FieldDiffs } from "#/components/tag-diff.tsx";
import { TagName } from "#/components/tag-icon.tsx";
import { Timeline } from "#/components/timeline.tsx";
import { Fold, useFold } from "#/components/ui/fold.tsx";
import { Device, When } from "#/components/when.tsx";
import { useDetailNav } from "#/context/detail-context.ts";
import type { EditHistoryEntry } from "#/lib/api.ts";
import { countOf } from "#/lib/format.ts";
import {
	blockEdits,
	changesOf,
	describeEdit,
	describeInBlock,
	type EditBlock,
	type EditDescription,
	type EditGroup,
	type ItemBlock,
	type SongsRun,
} from "#/lib/library-history.ts";
import type { useEditHistory } from "#/lib/queries.ts";
import { cn } from "#/lib/utils.ts";

/** Songs or tags a moment shows before "Show N more". */
const BLOCKS_SHOWN = 6;
/** Edits a moment on a song's card shows before "Show N more". */
const LINES_SHOWN = 8;
/** Song names a "Added 6 songs" line shows before "Show N more". */
const SONGS_SHOWN = 5;

const BLOCK_ICON: Record<ItemBlock["itemKind"], ReactNode> = {
	...ITEM_ICON,
	smart_folder: <Folder />,
	tag_custom: <Database />,
};

/**
 * Edits to one song or tag as a sync's review shows changes: the values that changed as the review's
 * tag pills, file moves as its move lines, then what was done in words. `children` are more
 * lines in words (the songs put in a tag or playlist).
 */
function EditChanges({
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
				<div key={move.key} className="pl-5">
					<Change.Path field="File" was={move.from} now={move.to} />
				</div>
			))}
			{(said.length > 0 || children) && (
				<ul className="space-y-0.5">
					{said.map(({ entry, said: words }) => (
						<li key={entry.n}>
							<Change.Line op={words.tone}>
								{words.label}
								{words.tag !== undefined && (
									<>
										{" "}
										<TagName name={words.tag} section="history" />
									</>
								)}
							</Change.Line>
						</li>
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
	const fold = useFold(run.songs, { first: SONGS_SHOWN });
	const [only] = run.songs;
	if (only !== undefined && run.songs.length === 1) {
		return (
			<li>
				<Change.Line op={run.tone}>
					{run.verb}{" "}
					<span data-in-words>
						<SongName name={songName(only)} trackId={only.song?.trackId ?? null} />
					</span>
					{run.after !== "" && ` ${run.after}`}
				</Change.Line>
			</li>
		);
	}
	return (
		<li>
			<Change.Line op={run.tone}>
				{run.label}
				<span data-in-words className="block text-muted-foreground">
					{fold.items.map((entry, i) => (
						<span key={entry.n}>
							{i > 0 && ", "}
							<SongName
								name={songName(entry)}
								trackId={entry.song?.trackId ?? null}
								className="hover:text-foreground"
							/>
						</span>
					))}
				</span>
				<Fold.More fold={fold} />
			</Change.Line>
		</li>
	);
}

/** A block not about a tag or playlist is a song's, or the library's own settings'. */
function songBlockIcon(block: Exclude<EditBlock, ItemBlock>): ReactNode {
	return block.edits[0]?.kind === "library_setting" ? <Settings2 /> : <FileAudio />;
}

/** One song or tag's edits in a moment, under its name. */
function Block({ block }: { block: EditBlock }) {
	return (
		<Timeline.Subject
			icon={block.kind === "item" ? BLOCK_ICON[block.itemKind] : songBlockIcon(block)}
			name={
				block.kind === "song" ? (
					<SongName
						name={block.title}
						trackId={block.trackId}
						className="touch-line min-w-0 truncate"
					/>
				) : block.tag !== null ? (
					<TagName name={block.tag} section="history" />
				) : (
					<span className="min-w-0 truncate">{block.title}</span>
				)
			}
		>
			<EditChanges entries={block.edits} describe={describeInBlock}>
				{block.kind === "item" && block.songs.map((run) => <SongsLine key={run.key} run={run} />)}
			</EditChanges>
		</Timeline.Subject>
	);
}

/** A moment's edits by song and tag, for where several songs and tags come up. */
export function EditBlocks({ entries }: { entries: readonly EditHistoryEntry[] }) {
	return (
		<Fold items={blockEdits(entries)} first={BLOCKS_SHOWN}>
			{(block) => <Block key={block.key} block={block} />}
		</Fold>
	);
}

/** A moment's edits each on its own line, for a song's card, where every edit is about that song. */
export function EditLines({ entries }: { entries: readonly EditHistoryEntry[] }) {
	const fold = useFold(entries, { first: LINES_SHOWN });
	return (
		<>
			<EditChanges entries={fold.items} describe={describeEdit} />
			<Fold.More fold={fold} />
		</>
	);
}

/** Edits a device made in one go: who and when over them, and how many. `children` show them. */
export function EditMoment({
	group,
	className,
	children,
}: {
	group: EditGroup;
	className?: string;
	children: ReactNode;
}) {
	return (
		<div className={cn("space-y-2 py-3", className)}>
			<Timeline.Moment count={countOf(group.entries.length, "edit")}>
				<Device name={group.device.name} here={group.device.here} /> <When at={group.at} />
			</Timeline.Moment>
			{children}
		</div>
	);
}

/**
 * The edits `history` read, newest first, for `children` to show; more load as the list scrolls.
 * While it reads, `reading` stands in.
 */
export function EditLog({
	history,
	empty,
	filtered = false,
	reading = <LoadingLine className="py-3">Reading the history…</LoadingLine>,
	children,
}: {
	history: ReturnType<typeof useEditHistory>;
	empty: string;
	/** The person narrowed the list, so an empty one is a search that found nothing. */
	filtered?: boolean;
	reading?: ReactNode;
	children: (entries: readonly EditHistoryEntry[]) => ReactNode;
}) {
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
		return reading;
	}
	const entries = history.data.pages.flat();
	if (entries.length === 0) {
		return <EmptyState kind={filtered ? "search" : "empty"} icon={<Pencil />} title={empty} />;
	}
	return (
		<>
			{children(entries)}
			<LoadMore
				more={history.hasNextPage && !history.isFetchingNextPage}
				onMore={() => void history.fetchNextPage()}
			/>
		</>
	);
}
