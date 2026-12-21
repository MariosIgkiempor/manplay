import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
	Check,
	ChevronRight,
	CircleAlert,
	CircleCheck,
	CircleX,
	Clock,
	History,
	X,
} from "lucide-react";
import { createContext, type ReactNode, useContext, useState } from "react";
import { type Brand, BrandIcon } from "#/components/brand-icon.tsx";
import { Change } from "#/components/change.tsx";
import { CreditLine } from "#/components/credit-line.tsx";
import { FailureList } from "#/components/failure-list.tsx";
import { EmptyState } from "#/components/page.tsx";
import { RunFiles } from "#/components/run-files.tsx";
import { Timeline } from "#/components/timeline.tsx";
import { Button } from "#/components/ui/button.tsx";
import { Fact, Facts } from "#/components/ui/facts.tsx";
import { Fold, useFold } from "#/components/ui/fold.tsx";
import { When } from "#/components/when.tsx";
import { dismissActivity, dismissSyncRuns } from "#/lib/api.ts";
import { duration } from "#/lib/format.ts";
import type { HistoryEntry, HistorySource, Part, Stat, Status } from "#/lib/history.ts";
import { PAGE_SIDES, ROW_HOVER } from "#/lib/page-layout.ts";
import { PLATFORM } from "#/lib/platform.ts";
import { groupByDay, statOp } from "#/lib/timeline.ts";
import { cn } from "#/lib/utils.ts";

const COLLAPSED_ROWS = 10;

const STATUS = {
	ok: { Icon: CircleCheck, tone: "text-success", label: "Completed" },
	partial: { Icon: CircleAlert, tone: "text-warning", label: "Completed with errors" },
	failed: { Icon: CircleX, tone: "text-destructive", label: "Failed" },
} as const satisfies Record<Status, unknown>;

/** A common failure in plain words: what went wrong, the fix, and the whole explanation. */
interface Tip {
	problem: string;
	fix: string;
	full: string;
}

/** Plain-language cause for the most common failures. */
function hint(error: string): Tip | null {
	if (/operation not permitted|permission denied/i.test(error)) {
		return {
			mac: {
				problem: "macOS blocks a folder",
				fix: "Allow dubpl8 in Privacy & Security",
				full: "macOS is blocking access to a folder. Grant dubpl8 (or the app that launches it) access under System Settings → Privacy & Security → Files & Folders / Full Disk Access.",
			},
			windows: {
				problem: "Windows blocks a folder",
				fix: "Check read-only and Controlled folder access",
				full: "Windows is blocking access to a folder. Check that the folder is not read-only, and that Controlled folder access in Windows Security allows dubpl8.",
			},
			linux: {
				problem: "No permission for a folder",
				fix: "Check who may read and write the folder",
				full: "Your user account may not read or write a folder. Check the folder's permissions in the file manager, and that a drive it is on is not mounted read-only.",
			},
		}[PLATFORM];
	}
	if (/access denied|\b40[13]\b/i.test(error)) {
		return {
			problem: "Credentials rejected",
			fix: "Check the key's permissions and bucket name",
			full: "The other side rejected the credentials. Check the key's permissions and the bucket name.",
		};
	}
	if (/unreachable|out of reach|timed out|dns|connect/i.test(error)) {
		return {
			problem: "Unreachable",
			fix: "Check your connection and that it is online",
			full: "It could not be reached. Check your connection and that it is online.",
		};
	}
	if (/MKCOL 409/i.test(error)) {
		return {
			problem: "Folder refused",
			fix: "Check the shared folder exists and is writable",
			full: "The folder there refused to create a folder. Check that the shared folder still exists and is writable.",
		};
	}
	if (/no such file|not found/i.test(error)) {
		return {
			problem: "File gone",
			fix: "Rescan your library",
			full: "The file or folder no longer exists. Rescan your library.",
		};
	}
	return null;
}

/**
 * The counts of a run on one line, zero ones left out, each signed by its op. In a row only what
 * changed shows; the details list everything, the counts of what was left alone included.
 */
function Figures({
	stats,
	source,
	all = false,
}: {
	stats: readonly Stat[];
	source: HistorySource;
	all?: boolean;
}) {
	const left = (s: Stat) => !all && statOp(s, source) === "skip";
	const shown = stats.filter((s) => s.n > 0 && !left(s));
	if (shown.length === 0) {
		return <span className="text-muted-foreground">Nothing changed</span>;
	}
	return (
		<span className="inline-flex items-center gap-x-3 whitespace-nowrap tabular-nums">
			{shown.map((s) => (
				<Change.Count key={s.label} op={statOp(s, source)} n={s.n}>
					{s.label}
				</Change.Count>
			))}
		</span>
	);
}

/**
 * A run's item, which the backend names "Artist — Album": the album as the name and the artist
 * after it as a credit, as albums read everywhere else. Anything else is shown as it is.
 */
function ItemName({ item }: { item: string }) {
	const [artist, ...rest] = item.split(" — ");
	const album = rest.join(" — ");
	if (artist === undefined || album === "") {
		return <span className="truncate">{item}</span>;
	}
	return (
		<>
			<span className="min-w-0 shrink truncate">{album}</span>
			<CreditLine artist={artist} className="shrink-[2]" />
		</>
	);
}

function PartDetail({
	part,
	source,
	titled,
}: {
	part: Part;
	source: HistorySource;
	titled: boolean;
}) {
	const tip = part.errors.map(hint).find((h) => h !== null);
	return (
		<div className="space-y-2 px-[var(--diff-inset)]">
			{titled && part.title && (
				<div className="flex flex-wrap items-center justify-between gap-2">
					<span className="break-words font-medium text-sm">{part.title}</span>
					<span className="flex items-center gap-1 text-muted-foreground text-xs">
						<Clock className="size-3" /> {duration(part.seconds)}
					</span>
				</div>
			)}
			<span className="block text-xs">
				<Figures stats={part.stats} source={source} all />
			</span>
			{/* What went wrong comes first: it is what a run is usually opened for. */}
			{tip && (
				<Facts label={tip.full} className="text-xs">
					<Fact tone="warn">{tip.problem}</Fact>
					<span className="text-muted-foreground">{tip.fix}</span>
				</Facts>
			)}
			{part.errors.length > 0 && (
				<FailureList messages={part.errors} total={part.failedTotal} heading={false} />
			)}
			{part.runId !== undefined && <RunFiles runId={part.runId} />}
			{part.items.length > 0 && (
				<ul className="max-h-60 columns-1 gap-x-8 overflow-auto text-sm @2xl/main:columns-2">
					{part.items.map((item) => (
						<li key={item} className="flex min-w-0 items-center gap-2 py-0.5" data-hint={item}>
							<Check aria-hidden="true" className="size-3 shrink-0 text-success" />
							<ItemName item={item} />
						</li>
					))}
				</ul>
			)}
		</div>
	);
}

const took = (e: HistoryEntry) => {
	const s = e.finishedAt - e.startedAt;
	return s > 0 ? `took ${duration(s)}` : undefined;
};

/** The mark each source's runs carry in a history of several. */
const SOURCE_BRAND: Record<HistorySource, Brand> = {
	import: "folder",
	rekordbox: "rekordbox",
	tailscale: "tailscale",
	r2: "cloudflare",
};

const EntryContext = createContext<HistoryEntry | null>(null);

function useEntry(): HistoryEntry {
	const entry = useContext(EntryContext);
	if (entry === null) {
		throw new Error("A run's parts go inside <HistoryList>");
	}
	return entry;
}

/** Which source the run is of, by its mark, for a history of several. */
function EntryMark() {
	const { source } = useEntry();
	return (
		<BrandIcon brand={SOURCE_BRAND[source]} className="size-5 shrink-0 self-center rounded-[5px]" />
	);
}

/** What the run did, in counts signed by their op. */
function EntryFigures() {
	const { stats, source } = useEntry();
	return <Figures stats={stats} source={source} />;
}

/** The run's own name, quieter, for a history whose runs are not all of the page's own place. */
function EntryTitle() {
	return <span className="min-w-0 truncate text-muted-foreground text-xs">{useEntry().title}</span>;
}

function Row({
	entry,
	children,
	open,
	onToggle,
	onDismiss,
}: {
	entry: HistoryEntry;
	children: ReactNode;
	open: boolean;
	onToggle: () => void;
	onDismiss: () => void;
}) {
	const { Icon, tone, label } = STATUS[entry.status];
	return (
		<li className="group/row">
			<div className={cn(PAGE_SIDES, "flex items-center gap-2 transition-colors", ROW_HOVER)}>
				<button
					type="button"
					aria-expanded={open}
					onClick={onToggle}
					className="flex min-w-0 flex-1 items-center gap-3 py-2 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring/60"
				>
					<ChevronRight
						className={cn(
							"size-4 shrink-0 text-muted-foreground transition-transform motion-reduce:transition-none",
							open && "rotate-90",
						)}
					/>
					<Icon role="img" aria-label={label} className={cn("size-4 shrink-0", tone)} />
					<span className="flex min-w-0 flex-1 items-baseline gap-3 text-sm leading-5">
						<EntryContext.Provider value={entry}>{children}</EntryContext.Provider>
					</span>
					<When at={entry.finishedAt} more={took(entry)} className="shrink-0" />
				</button>
				<Button
					variant="ghost"
					size="icon-xs"
					aria-label="Dismiss"
					className="text-muted-foreground opacity-0 transition-opacity focus-visible:opacity-100 group-hover/row:opacity-100 pointer-coarse:opacity-100"
					onClick={onDismiss}
				>
					<X />
				</Button>
			</div>
			{open && (
				<div className="fold-in space-y-4 border-hairline border-t bg-muted/50 py-3 pl-9 [--diff-inset:1rem]">
					{entry.parts.map((p) => (
						<PartDetail key={p.id} part={p} source={entry.source} titled={entry.parts.length > 1} />
					))}
				</div>
			)}
		</li>
	);
}

/**
 * Past runs under their day, newest first. Pressing one opens its details right under it. The
 * children are what each run's row says before its time, in the order given: what it did leads
 * (`HistoryList.Figures`), where it was follows, quieter (`HistoryList.Title`), and in a history of
 * several sources a mark first says which it is of (`HistoryList.Mark`).
 */
export function HistoryList({
	entries,
	empty,
	children,
}: {
	entries: readonly HistoryEntry[];
	empty: string;
	children: ReactNode;
}) {
	const queryClient = useQueryClient();
	const runs = useFold(entries, { first: COLLAPSED_ROWS });
	const [openKey, setOpenKey] = useState<string | null>(null);
	const dismiss = useMutation({
		mutationFn: (e: HistoryEntry) =>
			e.scope === "sync" ? dismissSyncRuns(e.ids) : dismissActivity(e.ids),
		onSuccess: async () => {
			await queryClient.invalidateQueries({ queryKey: ["sync-history"] });
			await queryClient.invalidateQueries({ queryKey: ["activity"] });
		},
	});
	if (entries.length === 0) {
		return <EmptyState icon={<History />} title={empty} />;
	}
	return (
		<>
			{/* One list, the day named once above its runs, instead of a card for every day. */}
			<Timeline>
				{groupByDay(runs.items, (e) => e.finishedAt).map((day) => (
					<Timeline.InlineDay key={day.key} label={day.label}>
						<ul className="divide-y divide-hairline border-hairline border-t">
							{day.items.map((e) => (
								<Row
									key={e.key}
									entry={e}
									open={openKey === e.key}
									onToggle={() => setOpenKey(openKey === e.key ? null : e.key)}
									onDismiss={() => dismiss.mutate(e)}
								>
									{children}
								</Row>
							))}
						</ul>
					</Timeline.InlineDay>
				))}
			</Timeline>
			{(runs.hidden > 0 || runs.opened) && (
				<div className={cn(PAGE_SIDES, "py-1")}>
					<Fold.More fold={runs} word="older" />
					<Fold.Less fold={runs} />
				</div>
			)}
		</>
	);
}

HistoryList.Mark = EntryMark;
HistoryList.Figures = EntryFigures;
HistoryList.Title = EntryTitle;
