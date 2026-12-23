import { FolderArchive, Trash2 } from "lucide-react";
import type { ReactNode } from "react";
import { FailureList } from "#/components/failure-list.tsx";
import { ResultHead } from "#/components/result-head.tsx";
import { SyncShell, type SyncShellVariant } from "#/components/sync-shell.tsx";
import { Timeline } from "#/components/timeline.tsx";
import { Button } from "#/components/ui/button.tsx";
import type { ApplySummary, LibraryOutcome, PullOutcome } from "#/lib/api.ts";
import { readFailure } from "#/lib/failures.ts";
import { countOf } from "#/lib/format.ts";
import { type OpCount, sumOps } from "#/lib/ops.ts";
import { TRASH } from "#/lib/platform.ts";

/** Things worth knowing about a library sync that are not errors. */
function libraryNotes(l: LibraryOutcome): string[] {
	const notes: string[] = [];
	if (l.clockWrong) {
		notes.push(
			"Set this device's date, time and time zone. Other devices hold back your edits until then.",
		);
	}
	if (l.held > 0) {
		notes.push(
			`${l.held.toLocaleString()} edits held back: another device's clock is ahead of yours.`,
		);
	}
	if (l.deleteHold) {
		notes.push(
			`${l.deleteHold.count.toLocaleString()} deletions need your answer under Changes. Nothing else arrives until then.`,
		);
	}
	return notes;
}

/** Where a destination's replaced and removed files were backed up. */
function BackedUp({ dir }: { dir: string | null }) {
	if (!dir) {
		return null;
	}
	return (
		<div className="space-y-0.5 text-muted-foreground text-xs">
			<p className="flex items-center gap-1.5">
				<FolderArchive className="size-3.5 shrink-0" />
				Backed up, kept for 30 days
			</p>
			<p data-copyable className="break-all font-mono opacity-70">
				{dir}
			</p>
		</div>
	);
}

/** How many library files the destination's copy replaced, now in the Trash. */
function InTrash({ n }: { n: number }) {
	if (n === 0) {
		return null;
	}
	return (
		<p className="flex items-center gap-1.5 text-muted-foreground text-xs">
			<Trash2 className="size-3.5 shrink-0" />
			{n.toLocaleString()} replaced {n === 1 ? "file is" : "files are"} in the {TRASH}
		</p>
	);
}

/** One part of what a sync did: what it was with and its counts, over what is worth knowing. */
function Block({
	title,
	counts,
	children,
}: {
	title: string;
	counts: readonly OpCount[];
	children?: ReactNode;
}) {
	return (
		<section className="space-y-3 border-hairline border-b px-[var(--diff-inset)] py-4 last:border-b-0">
			<div className="flex flex-wrap items-baseline gap-x-3">
				<h3 className="break-words font-semibold text-sm">{title}</h3>
				{counts.length > 0 ? (
					<Timeline.Counts counts={counts} />
				) : (
					<span className="text-muted-foreground text-xs">Nothing changed</span>
				)}
			</div>
			{children}
		</section>
	);
}

/** Tags and playlists exchanged with a Remote Library. */
function LibraryBlock({ outcome }: { outcome: LibraryOutcome }) {
	const notes = libraryNotes(outcome);
	return (
		<Block
			title={`Library data: ${outcome.name}`}
			counts={sumOps([
				{ op: "upload", n: outcome.sent },
				{ op: "download", n: outcome.received },
				{ op: "fail", n: outcome.error === null ? 0 : 1 },
			])}
		>
			{outcome.error !== null && <FailureList failures={[readFailure(outcome.error)]} />}
			{notes.map((note) => (
				<p key={note} className="text-sm">
					{note}
				</p>
			))}
		</Block>
	);
}

/** What the songs that came in did, over all the places they came from. */
function pulledCounts(pulled: readonly PullOutcome[]): OpCount[] {
	return sumOps(
		pulled.flatMap((from) => [
			{ op: "download", n: from.pulled } as const,
			{ op: "skip", n: from.skipped } as const,
			{ op: "fail", n: from.failedTotal } as const,
		]),
	);
}

const pushedCounts = (to: ApplySummary): OpCount[] =>
	sumOps([
		{ op: "upload", n: to.uploaded },
		{ op: "change", n: to.merged },
		{ op: "download", n: to.updated },
		{ op: "move", n: to.moved },
		{ op: "remove", n: to.deleted + to.sidecarsRemoved },
		{ op: "fail", n: to.failedTotal },
	]);

/**
 * What a sync did, per destination, with the Done button pinned to the bottom. Used for the pull
 * and the push of one run together.
 */
export function SyncResult({
	pulled,
	pushed,
	library = [],
	variant,
	onDone,
}: {
	pulled: PullOutcome[];
	pushed: ApplySummary[];
	/** Tags and playlists exchanged with destinations that share them. */
	library?: LibraryOutcome[];
	variant: SyncShellVariant;
	onDone: () => void;
}) {
	const counts = sumOps([...pulledCounts(pulled), ...pushed.flatMap(pushedCounts)]);
	const unchanged = counts.find(({ op }) => op === "fail")?.n ?? 0;
	const libraryFailed = library.some((l) => l.error !== null);
	const failed = libraryFailed || unchanged > 0;
	const cameIn = pulledCounts(pulled);
	return (
		<SyncShell
			variant={variant}
			footer={
				<Button className="w-full" onClick={onDone}>
					Done
				</Button>
			}
		>
			<div className="border-hairline border-b px-[var(--diff-inset)] py-4">
				<ResultHead
					title={failed ? "Sync finished with errors" : "Sync complete"}
					counts={libraryFailed ? sumOps([...counts, { op: "fail", n: 1 }]) : counts}
				>
					{unchanged > 0 && (
						<p className="text-muted-foreground text-sm">
							{countOf(unchanged, "file")} left unchanged
						</p>
					)}
				</ResultHead>
			</div>
			{library.map((outcome) => (
				<LibraryBlock key={outcome.targetId} outcome={outcome} />
			))}
			{pulled.length > 0 && (
				<Block title="Downloaded" counts={cameIn}>
					{cameIn.some(({ op }) => op === "fail") && (
						<FailureList
							failures={pulled.flatMap((from) => from.failed.map(readFailure))}
							total={pulled.reduce((sum, from) => sum + from.failedTotal, 0)}
						/>
					)}
				</Block>
			)}
			{pushed.map((to) => (
				<Block key={to.targetId} title={to.name} counts={pushedCounts(to)}>
					{to.failedTotal > 0 && (
						<FailureList failures={to.failed.map(readFailure)} total={to.failedTotal} />
					)}
					<BackedUp dir={to.backupDir} />
					<InTrash n={to.updated} />
					{to.sidecarsRemoved > 0 && (
						<p className="text-muted-foreground text-xs">
							{countOf(to.sidecarsRemoved, "macOS ._ file")} removed
						</p>
					)}
				</Block>
			))}
		</SyncShell>
	);
}
