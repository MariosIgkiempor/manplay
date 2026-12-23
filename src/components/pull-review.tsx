import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Download, ShieldCheck } from "lucide-react";
import { useEffect, useId, useState } from "react";
import { Change } from "#/components/change.tsx";
import { FailureList } from "#/components/failure-list.tsx";
import { FileGroup, type FileOp, type FilePick, TickBox } from "#/components/file-ops.tsx";
import { FormFooter } from "#/components/form-frame.tsx";
import { EmptyState, ErrorState } from "#/components/page.tsx";
import { Progress } from "#/components/progress.tsx";
import { ResultHead } from "#/components/result-head.tsx";
import { SearchField } from "#/components/search-field.tsx";
import { Timeline } from "#/components/timeline.tsx";
import { Button } from "#/components/ui/button.tsx";
import { Fold, useFold } from "#/components/ui/fold.tsx";
import {
	onPullProgress,
	type PullOutcome,
	type PullProgress,
	type RemoteFile,
	remotePull,
	remoteVerify,
	type Verified,
} from "#/lib/api.ts";
import { foldText } from "#/lib/compare-text.ts";
import { readFailure } from "#/lib/failures.ts";
import { formatBytes } from "#/lib/format.ts";
import { sumOps } from "#/lib/ops.ts";
import { PAGE_SIDES } from "#/lib/page-layout.ts";
import { groupByDir } from "#/lib/path-parts.ts";
import { useTargetScan } from "#/lib/queries.ts";
import { cn } from "#/lib/utils.ts";

const key = (f: RemoteFile) => f.rel.join("/");
const dirOf = (f: RemoteFile) => f.rel.slice(0, -1).join("/") || "(top level)";
const nameOf = (f: RemoteFile) => f.rel.at(-1) ?? "";

/** Folders listed at once, and the more each press shows. */
const FOLDER_FOLD = { first: 40, page: 40 };

function Notice({ text, onDone }: { text: string; onDone: () => void }) {
	return (
		<div>
			<p className={cn(PAGE_SIDES, "py-4 text-sm")}>{text}</p>
			<FormFooter>
				<Button onClick={onDone}>Done</Button>
			</FormFooter>
		</div>
	);
}

/** A destination file a download could copy in. */
interface PullFile extends FileOp {
	file: RemoteFile;
	/** Why it might not be wanted. */
	note: string | null;
}

function noteOn(file: RemoteFile, verdict: Verified | undefined): string | null {
	if (verdict !== undefined) {
		if (verdict.duplicateOf) {
			return `Duplicate of ${verdict.duplicateOf}`;
		}
		return verdict.checked ? null : "Not compared";
	}
	return file.otherFormat === null ? null : `In library as .${file.otherFormat}`;
}

const pullFile = (file: RemoteFile, verdict: Verified | undefined): PullFile => ({
	key: key(file),
	op: "download",
	file,
	note: noteOn(file, verdict),
});

/** One file of the download: its tick, its name, its size, and why it might not be wanted. */
function PullRow({
	file,
	pick,
	onToggle,
}: {
	file: PullFile;
	pick: FilePick<PullFile>;
	onToggle: () => void;
}) {
	const tickId = useId();
	const on = pick.picked(file);
	const { note } = file;
	return (
		<Timeline.Row
			className="px-[var(--diff-inset)]"
			row={{
				key: file.key,
				op: file.op,
				subject: { kind: "file", path: file.file.rel },
				details: note === null ? [] : [{ kind: "note", field: "File", text: note }],
				size: file.file.size,
			}}
			tick={
				<TickBox
					id={tickId}
					label={file.key}
					on={on}
					disabled={pick.locked?.(file) ?? false}
					onChange={onToggle}
				/>
			}
			tickId={tickId}
			off={!on}
		/>
	);
}

/** A folder path as a breadcrumb: parent folders muted, the folder itself in full strength. */
function FolderPath({ dir }: { dir: string }) {
	const parts = dir.split("/");
	const last = parts.pop();
	return (
		<span className="min-w-0 break-words">
			{parts.map((p, i) => (
				// biome-ignore lint/suspicious/noArrayIndexKey: path segments can repeat
				<span key={i} className="text-muted-foreground">
					{p}
					<span className="px-1 opacity-50">/</span>
				</span>
			))}
			<span className="font-medium">{last}</span>
		</span>
	);
}

function PullResult({ outcome: r, onDone }: { outcome: PullOutcome; onDone: () => void }) {
	return (
		<div>
			<div className={cn(PAGE_SIDES, "py-4")}>
				<ResultHead
					title={
						r.failedTotal > 0 ? `Downloaded with ${r.failedTotal} errors` : "Download complete"
					}
					counts={sumOps([
						{ op: "download", n: r.pulled },
						{ op: "skip", n: r.skipped },
						{ op: "fail", n: r.failedTotal },
					])}
				>
					{r.pulled + r.skipped === 0 && (
						<p className="text-muted-foreground text-sm">Nothing was downloaded</p>
					)}
				</ResultHead>
			</div>
			{r.failedTotal > 0 && (
				<div className={cn(PAGE_SIDES, "border-hairline border-y py-4 [--diff-inset:1.25rem]")}>
					<FailureList failures={r.failed.map(readFailure)} total={r.failedTotal} />
				</div>
			)}
			<FormFooter>
				<Button onClick={onDone}>Done</Button>
			</FormFooter>
		</div>
	);
}

/**
 * Lists audio files that sit on a destination but are missing from the library, and lets the user
 * bring them in: right after joining a library there, and from a Backup that found files not its
 * own. Whatever opens it queued a read of the destination; this waits for it.
 */
export function PullReview({ targetId, onDone }: { targetId: number; onDone: () => void }) {
	const read = useTargetScan(targetId);
	const error = read.isError ? String(read.error) : (read.data?.pull.error ?? null);
	if (error === null && !read.data) {
		return <EmptyState kind="loading" title="Checking the folder…" />;
	}
	if (error !== null || !read.data) {
		return (
			<ErrorState
				error={error ?? "The folder could not be read."}
				onRetry={() => void read.refetch()}
				action={
					<Button size="sm" variant="outline" onClick={onDone}>
						Skip
					</Button>
				}
			/>
		);
	}
	const scan = read.data.pull;
	if (scan.missing.length === 0) {
		return <Notice text={scan.total === 0 ? "Folder empty" : "Nothing new here"} onDone={onDone} />;
	}
	return <Picker targetId={targetId} missing={scan.missing} onDone={onDone} />;
}

const filterFiles = (files: RemoteFile[], needle: string) =>
	needle === "" ? files : files.filter((f) => foldText(key(f)).includes(needle));

function FilterBar({
	query,
	onQuery,
	shown,
	active,
	disabled,
	onOnly,
}: {
	query: string;
	onQuery: (q: string) => void;
	shown: number;
	active: boolean;
	disabled: boolean;
	onOnly: () => void;
}) {
	return (
		<div className="flex flex-wrap items-center gap-2 border-hairline border-b px-[var(--diff-inset)] py-2">
			<SearchField
				value={query}
				onChange={onQuery}
				placeholder="Filter files"
				label="Filter files"
				className="flex-1"
			/>
			{active && (
				<Button variant="outline" size="sm" disabled={disabled || shown === 0} onClick={onOnly}>
					Download only these ({shown.toLocaleString()})
				</Button>
			)}
		</div>
	);
}

/** The songs a pull would copy in, folder by folder, with a filter. Ticks belong to the caller. */
function Picker({
	targetId,
	missing,
	onDone,
}: {
	targetId: number;
	missing: RemoteFile[];
	onDone: () => void;
}) {
	const queryClient = useQueryClient();
	const [skipped, setSkipped] = useState<Set<string>>(
		() => new Set(missing.filter((f) => f.otherFormat).map(key)),
	);
	const [verdicts, setVerdicts] = useState<Map<string, Verified>>(new Map());
	const verify = useMutation({
		mutationFn: (files: string[][]) => remoteVerify(targetId, files),
		onSuccess: (results) => {
			setVerdicts(
				(prev) => new Map([...prev, ...results.map((r) => [r.rel.join("/"), r] as const)]),
			);
			// Identical audio is already in the library: untick it.
			setSkipped(
				(prev) =>
					new Set([...prev, ...results.filter((r) => r.duplicateOf).map((r) => r.rel.join("/"))]),
			);
		},
	});
	const [progress, setProgress] = useState<PullProgress | null>(null);
	const pull = useMutation({
		mutationFn: (files: string[][]) => remotePull(targetId, files),
		onSettled: async () => {
			await queryClient.invalidateQueries({ queryKey: ["tracks"] });
			await queryClient.invalidateQueries({ queryKey: ["library-root"] });
			await queryClient.invalidateQueries({ queryKey: ["library-status"] });
			await queryClient.invalidateQueries({ queryKey: ["playlists"] });
		},
	});

	useEffect(() => {
		const unlisten = onPullProgress(setProgress);
		return () => {
			void unlisten.then((f) => f());
		};
	}, []);

	const [query, setQuery] = useState("");
	const needle = foldText(query.trim());
	const matching = filterFiles(missing, needle);
	const folders = useFold(
		groupByDir(
			matching.map((f) => pullFile(f, verdicts.get(key(f)))),
			(p) => dirOf(p.file),
			(p) => nameOf(p.file),
		),
		FOLDER_FOLD,
	);

	if (pull.isSuccess) {
		return <PullResult outcome={pull.data} onDone={onDone} />;
	}
	const chosen = missing.filter((f) => !skipped.has(key(f)));
	const all = chosen.length === missing.length;
	const busy = pull.isPending || verify.isPending;
	const toggle = (file: PullFile) =>
		setSkipped((prev) => {
			const next = new Set(prev);
			if (!next.delete(file.key)) {
				next.add(file.key);
			}
			return next;
		});
	const pick: FilePick<PullFile> = {
		picked: (p) => !skipped.has(p.key),
		toggleAll: (files, on) =>
			setSkipped((prev) => {
				const next = new Set(prev);
				for (const p of files) {
					if (on) {
						next.delete(p.key);
					} else {
						next.add(p.key);
					}
				}
				return next;
			}),
		locked: () => busy,
	};
	const duplicates = missing.filter((f) => verdicts.get(key(f))?.duplicateOf).length;
	const otherFormat = missing.filter((f) => !verdicts.has(key(f)) && f.otherFormat).length;
	return (
		<div className="[--diff-inset:1rem] sm:[--diff-inset:1.25rem]">
			<div className="space-y-2 border-hairline border-b px-[var(--diff-inset)] py-4">
				<h2 className="font-semibold text-xl tracking-tight">
					{missing.length.toLocaleString()} {missing.length === 1 ? "song" : "songs"} not in your
					library
				</h2>
				<span className="inline-flex flex-wrap gap-x-4 gap-y-1 text-sm">
					<Change.Count op="download" n={missing.length - duplicates - otherFormat}>
						new
					</Change.Count>
					<Change.Count op="skip" n={duplicates}>
						duplicate
					</Change.Count>
					<Change.Count op="skip" n={otherFormat}>
						other format
					</Change.Count>
				</span>
			</div>

			<FilterBar
				query={query}
				onQuery={setQuery}
				shown={matching.length}
				active={needle !== ""}
				disabled={busy}
				onOnly={() => setSkipped(new Set(missing.filter((f) => !matching.includes(f)).map(key)))}
			/>

			<div>
				{folders.items.map(([dir, files]) => (
					<section key={dir} className="border-hairline border-b last:border-b-0">
						{/* The whole heading ticks the folder; it stays at the top while its rows scroll. */}
						{/* biome-ignore lint/a11y/noLabelWithoutControl: the group's tick-all box is inside */}
						<label className="sticky top-0 z-10 block cursor-pointer border-hairline border-b bg-well px-[var(--diff-inset,0.75rem)] py-2 text-sm has-disabled:cursor-default">
							<FileGroup
								files={files}
								pick={pick}
								label={`Select all in ${dir}`}
								className="gap-2.5"
							>
								<FolderPath dir={dir} />
							</FileGroup>
						</label>
						<Timeline.List className="py-1.5">
							{files.map((file) => (
								<PullRow key={file.key} file={file} pick={pick} onToggle={() => toggle(file)} />
							))}
						</Timeline.List>
					</section>
				))}
				<Fold.More fold={folders} className="mx-[var(--diff-inset)] my-2" />
			</div>

			<FormFooter
				status={pickerStatus(verify.error ?? pull.error, busy ? progress : null, chosen)}
				warn={verify.isError || pull.isError}
			>
				<Button
					variant="ghost"
					size="sm"
					disabled={busy}
					onClick={() => setSkipped(all ? new Set(missing.map(key)) : new Set())}
				>
					{all ? "Select none" : "Select all"}
				</Button>
				<Button
					variant="outline"
					size="sm"
					disabled={busy || chosen.length === 0}
					onClick={() => verify.mutate(chosen.map((f) => f.rel))}
				>
					<ShieldCheck /> {verify.isPending ? "Checking…" : "Check for duplicates"}
				</Button>
				<Button variant="outline" size="sm" onClick={onDone} disabled={pull.isPending}>
					Skip
				</Button>
				<Button
					size="sm"
					disabled={busy || chosen.length === 0}
					onClick={() => pull.mutate(chosen.map((f) => f.rel))}
				>
					<Download />{" "}
					{pull.isPending ? "Downloading…" : `Download ${chosen.length.toLocaleString()}`}
				</Button>
			</FormFooter>
		</div>
	);
}

const totalSize = (files: RemoteFile[]) => files.reduce((n, f) => n + f.size, 0);

/** The footer's line: why the last step failed, how far a pull is, or what it would copy. */
function pickerStatus(error: Error | null, progress: PullProgress | null, chosen: RemoteFile[]) {
	if (error !== null) {
		return String(error);
	}
	if (progress !== null && progress.total > 0) {
		return (
			<Progress of={progress}>
				<Progress.Bar />
				<Progress.Line>
					<Progress.Current />
					<Progress.Counts />
				</Progress.Line>
			</Progress>
		);
	}
	if (chosen.length === 0) {
		return "Nothing selected";
	}
	return `${chosen.length.toLocaleString()} to download, ${formatBytes(totalSize(chosen))}`;
}
