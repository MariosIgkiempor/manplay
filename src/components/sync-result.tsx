import { CheckCircle2, FolderArchive, Trash2, TriangleAlert } from "lucide-react";
import type { ReactNode } from "react";
import { Change } from "#/components/change.tsx";
import { FailureList } from "#/components/failure-list.tsx";
import { SyncShell, type SyncShellVariant } from "#/components/sync-shell.tsx";
import { Button } from "#/components/ui/button.tsx";
import type { ApplySummary, LibraryOutcome, PullOutcome } from "#/lib/api.ts";
import type { Op } from "#/lib/ops.ts";
import { TRASH } from "#/lib/platform.ts";
import { cn } from "#/lib/utils.ts";

/** Things worth knowing about a library sync that are not errors. */
function libraryNotes(l: LibraryOutcome): string[] {
	const notes: string[] = [];
	if (l.clockWrong) {
		notes.push(
			"Clock wrong: set date, time and time zone (automatic if you can). Other devices hold back your edits until then.",
		);
	}
	if (l.held > 0) {
		notes.push(
			`${l.held.toLocaleString()} edits held back: another device's clock is ahead of yours.`,
		);
	}
	if (l.deleteHold) {
		notes.push(
			`${l.deleteHold.count.toLocaleString()} deletions from another device are waiting: choose under Changes. Nothing else arrives until then.`,
		);
	}
	if (l.newDeviceId) {
		notes.push(
			"Device ID was in use by another copy (copied app data or a backup). New ID given; nothing lost.",
		);
	}
	return notes;
}

/** One figure of the result: a count of an op, big and signed in its colour, over what it counts. */
interface Stat {
	op: Op;
	n: number;
	label: string;
}

/** A block's figures side by side, or "Nothing changed" when every one is zero. */
function Stats({ stats }: { stats: readonly Stat[] }) {
	const shown = stats.filter((s) => s.n > 0);
	if (shown.length === 0) {
		return <p className="text-muted-foreground text-sm">Nothing changed</p>;
	}
	return (
		<div className="flex flex-wrap gap-x-8 gap-y-3">
			{shown.map((s) => (
				<div key={s.label} className="min-w-0">
					<Change.Count op={s.op} n={s.n} className="block text-2xl leading-none" />
					<p className="mt-1 text-muted-foreground text-xs">{s.label}</p>
				</div>
			))}
		</div>
	);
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
				Backed up first, kept for 30 days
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

/** A destination, or the pull: its title over its parts, a full-width section. */
function Block({ title, children }: { title: string; children: ReactNode }) {
	return (
		<section className="space-y-4 border-hairline border-b px-[var(--diff-inset)] py-4 last:border-b-0">
			<h3 className="break-words font-semibold text-sm">{title}</h3>
			{children}
		</section>
	);
}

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
	const errors =
		pulled.reduce((n, p) => n + p.failedTotal, 0) +
		pushed.reduce((n, p) => n + p.failedTotal, 0) +
		library.filter((l) => l.error !== null).length;
	const Icon = errors > 0 ? TriangleAlert : CheckCircle2;
	const sum = <T,>(items: T[], pick: (t: T) => number) => items.reduce((n, i) => n + pick(i), 0);
	return (
		<SyncShell
			variant={variant}
			footer={
				<Button className="w-full" onClick={onDone}>
					Done
				</Button>
			}
		>
			<div>
				<header className="flex items-center gap-3 border-hairline border-b px-[var(--diff-inset)] py-4">
					<Icon className={cn("size-8 shrink-0", errors > 0 ? "text-warning" : "text-success")} />
					<div>
						<h2 className="font-semibold text-xl tracking-tight">
							{errors > 0 ? "Sync finished with errors" : "Sync complete"}
						</h2>
						{errors > 0 && (
							<p className="text-muted-foreground text-sm">
								{errors.toLocaleString()} {errors === 1 ? "file" : "files"} left unchanged
							</p>
						)}
					</div>
				</header>
				<div>
					{library.map((l) => {
						const notes = [...(l.error ? [l.error] : []), ...libraryNotes(l)];
						return (
							<Block key={`library-${l.targetId}`} title={`Library data: ${l.name}`}>
								<Stats
									stats={[
										{ op: "upload", n: l.sent, label: "library edits sent" },
										{ op: "download", n: l.received, label: "received" },
									]}
								/>
								{notes.length > 0 && (
									<FailureList messages={notes} total={notes.length} outcome="not shared" />
								)}
							</Block>
						);
					})}
					{pulled.length > 0 && (
						<Block title="Pull into your library">
							<Stats
								stats={[
									{ op: "download", n: sum(pulled, (p) => p.pulled), label: "pulled" },
									{ op: "skip", n: sum(pulled, (p) => p.skipped), label: "already there" },
								]}
							/>
							{sum(pulled, (p) => p.failedTotal) > 0 && (
								<FailureList
									messages={pulled.flatMap((p) => p.failed)}
									total={sum(pulled, (p) => p.failedTotal)}
								/>
							)}
						</Block>
					)}
					{pushed.map((r) => (
						<Block key={r.targetId} title={r.name}>
							<Stats
								stats={[
									{ op: "upload", n: r.uploaded, label: "pushed" },
									{ op: "change", n: r.merged, label: "merged" },
									{ op: "download", n: r.updated, label: "updated in your library" },
									{ op: "move", n: r.moved, label: "moved" },
									{ op: "remove", n: r.deleted, label: "deleted" },
									{ op: "remove", n: r.sidecarsRemoved, label: "macOS ._ files removed" },
								]}
							/>
							<BackedUp dir={r.backupDir} />
							<InTrash n={r.updated} />
							{r.failedTotal > 0 && (
								<FailureList messages={r.failed} total={r.failedTotal} outcome="left unchanged" />
							)}
						</Block>
					))}
				</div>
			</div>
		</SyncShell>
	);
}
