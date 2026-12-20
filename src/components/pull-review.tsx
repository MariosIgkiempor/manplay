import { useMutation, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, Download, ShieldCheck } from "lucide-react";
import { useEffect, useState } from "react";
import {
	DiffHunk,
	DiffRow,
	groupByDir,
	RunProgress,
	Tally,
	type Tone,
} from "#/components/diff-view.tsx";
import { FailureList } from "#/components/failure-list.tsx";
import { FormFooter } from "#/components/form-frame.tsx";
import { EmptyState, ErrorState } from "#/components/page.tsx";
import { SearchField } from "#/components/search-field.tsx";
import { Button } from "#/components/ui/button.tsx";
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
import { formatBytes } from "#/lib/format.ts";
import { PAGE_SIDES } from "#/lib/page-layout.ts";
import { useTargetScan } from "#/lib/queries.ts";
import { cn } from "#/lib/utils.ts";

const key = (f: RemoteFile) => f.rel.join("/");
const dirOf = (f: RemoteFile) => f.rel.slice(0, -1).join("/") || "(top level)";
const nameOf = (f: RemoteFile) => f.rel.at(-1) ?? "";
const HUNKS_PER_PAGE = 40;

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

/** How one destination file looks in the diff, and why. */
function describe(
	file: RemoteFile,
	verdict: Verified | undefined,
): { tone: Tone; note: string | null } {
	if (verdict?.duplicateOf) {
		return { tone: "change", note: `Duplicate of ${verdict.duplicateOf}` };
	}
	if (verdict && !verdict.checked) {
		return { tone: "add", note: "Not compared" };
	}
	if (!verdict && file.otherFormat) {
		return { tone: "move", note: `In library as .${file.otherFormat}` };
	}
	return { tone: "add", note: null };
}

function FileRow({
	file,
	picked,
	verdict,
	disabled,
	onToggle,
}: {
	file: RemoteFile;
	picked: boolean;
	verdict: Verified | undefined;
	disabled: boolean;
	onToggle: () => void;
}) {
	const { tone, note } = describe(file, verdict);
	return (
		<DiffRow
			tone={tone}
			name={nameOf(file)}
			detail={note}
			picked={picked}
			onToggle={onToggle}
			disabled={disabled}
			label={key(file)}
			aside={formatBytes(file.size)}
		/>
	);
}

function PullResult({ outcome: r, onDone }: { outcome: PullOutcome; onDone: () => void }) {
	return (
		<div>
			<div className={cn(PAGE_SIDES, "space-y-2 py-4")}>
				<div className="flex items-center gap-2">
					<CheckCircle2
						className={`size-5 ${r.failedTotal > 0 ? "text-warning" : "text-success"}`}
					/>
					<h3 className="font-semibold text-xl tracking-tight">
						{r.failedTotal > 0 ? `Pulled with ${r.failedTotal} errors` : "Pull complete"}
					</h3>
				</div>
				<Tally
					items={[
						{ tone: "add", label: "pulled", count: r.pulled },
						{ tone: "change", label: "already existed", count: r.skipped },
					]}
					empty="Nothing was pulled"
				/>
			</div>
			{r.failedTotal > 0 && (
				<div className={cn(PAGE_SIDES, "border-hairline border-y py-4 [--diff-inset:1.25rem]")}>
					<FailureList messages={r.failed} total={r.failedTotal} />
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
		return (
			<Notice
				text={
					scan.total === 0
						? "Folder empty: nothing to bring in."
						: "Your library has every audio file here."
				}
				onDone={onDone}
			/>
		);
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
				placeholder="Filter by artist, album or file name"
				label="Filter files"
				className="flex-1"
			/>
			{active && (
				<Button
					variant="outline"
					size="sm"
					disabled={disabled || shown === 0}
					onClick={onOnly}
					data-hint="Tick only the files shown, untick everything else"
				>
					Pull only these ({shown.toLocaleString()})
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

	const [shown, setShown] = useState(HUNKS_PER_PAGE);
	const [query, setQuery] = useState("");

	if (pull.isSuccess) {
		return <PullResult outcome={pull.data} onDone={onDone} />;
	}
	const chosen = missing.filter((f) => !skipped.has(key(f)));
	const all = chosen.length === missing.length;
	const busy = pull.isPending || verify.isPending;
	const toggle = (f: RemoteFile) =>
		setSkipped((prev) => {
			const next = new Set(prev);
			if (!next.delete(key(f))) {
				next.add(key(f));
			}
			return next;
		});
	const toggleGroup = (files: RemoteFile[], on: boolean) =>
		setSkipped((prev) => {
			const next = new Set(prev);
			for (const f of files) {
				if (on) {
					next.delete(key(f));
				} else {
					next.add(key(f));
				}
			}
			return next;
		});
	const needle = foldText(query.trim());
	const matching = filterFiles(missing, needle);
	const hunks = groupByDir(matching, dirOf, nameOf);
	const duplicates = missing.filter((f) => verdicts.get(key(f))?.duplicateOf).length;
	const otherFormat = missing.filter((f) => !verdicts.has(key(f)) && f.otherFormat).length;
	return (
		<div className="[--diff-inset:1rem] sm:[--diff-inset:1.25rem]">
			<div className="space-y-2 border-hairline border-b px-[var(--diff-inset)] py-4">
				<h2 className="font-semibold text-xl tracking-tight">
					{missing.length.toLocaleString()} {missing.length === 1 ? "track" : "tracks"} not in your
					library
				</h2>
				<Tally
					items={[
						{ tone: "add", label: "new", count: missing.length - duplicates - otherFormat },
						{ tone: "change", label: "duplicate", count: duplicates },
						{ tone: "move", label: "other format", count: otherFormat },
					]}
				/>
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
				{hunks.slice(0, shown).map(([dir, files]) => (
					<DiffHunk
						key={dir}
						dir={dir}
						total={files.length}
						picked={files.filter((f) => !skipped.has(key(f))).length}
						onToggleAll={(on) => toggleGroup(files, on)}
						disabled={busy}
						tallies={(["add", "change", "move"] as const).map((tone) => ({
							tone,
							count: files.filter((f) => describe(f, verdicts.get(key(f))).tone === tone).length,
						}))}
					>
						{files.map((f) => (
							<FileRow
								key={key(f)}
								file={f}
								picked={!skipped.has(key(f))}
								verdict={verdicts.get(key(f))}
								disabled={busy}
								onToggle={() => toggle(f)}
							/>
						))}
					</DiffHunk>
				))}
				{hunks.length > shown && (
					<Button
						variant="ghost"
						size="sm"
						className="mx-[var(--diff-inset)] my-2"
						onClick={() => setShown(shown + HUNKS_PER_PAGE)}
					>
						Show more folders ({hunks.length - shown} hidden)
					</Button>
				)}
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
					data-hint="Compares audio content with your library. Reads a few KB per file."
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
					{pull.isPending ? "Pulling…" : `Pull ${chosen.length.toLocaleString()} into library`}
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
		return <RunProgress done={progress.done} total={progress.total} current={progress.current} />;
	}
	if (chosen.length === 0) {
		return "Nothing selected";
	}
	return `${chosen.length.toLocaleString()} to pull, ${formatBytes(totalSize(chosen))}`;
}
