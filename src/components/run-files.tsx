import { FailureList } from "#/components/failure-list.tsx";
import { ErrorLine, LoadingLine } from "#/components/page.tsx";
import { Timeline } from "#/components/timeline.tsx";
import { Button } from "#/components/ui/button.tsx";
import type { RunFile } from "#/lib/api.ts";
import { foldText } from "#/lib/compare-text.ts";
import { readFailure } from "#/lib/failures.ts";
import { type HistoryEntry, runFailures, runFileRow } from "#/lib/history.ts";
import type { ChangeRow } from "#/lib/moments.ts";

/** How the read of a run's files stands. */
export interface RunFilesRead {
	data: readonly RunFile[] | undefined;
	isError: boolean;
	refetch: () => unknown;
}

/** An opened run was opened for its rows, so more of them show at once than in a list of moments. */
const OPEN_ROWS = { most: 24, first: 20 };
const succeeded = (file: RunFile) => file.error === null;

function Listed({
	entry,
	files,
	query,
}: {
	entry: HistoryEntry;
	files: readonly RunFile[];
	query: string;
}) {
	const needle = foldText(query.trim());
	const shown = files.filter(
		(file) => needle === "" || foldText(`${file.from ?? ""} ${file.path}`).includes(needle),
	);
	const failures = runFailures(needle === "" ? entry.errors : [], shown);
	const failed = entry.recorded.counts.find(({ op }) => op === "fail")?.n ?? 0;
	const rows = shown.filter(succeeded).map(runFileRow);
	return (
		<>
			{failures.length > 0 && (
				<FailureList
					failures={failures}
					total={needle === "" ? Math.max(failed, failures.length) : failures.length}
				/>
			)}
			{rows.length > 0 && <Timeline.Rows key={needle} rows={rows} fold={OPEN_ROWS} />}
			{shown.length === 0 && needle !== "" && (
				<p className="pl-6 text-muted-foreground text-sm">No file matches</p>
			)}
			{files.length === 0 && entry.recorded.touched > 0 && (
				<p className="pl-6 text-muted-foreground text-sm">Files are listed for 90 days</p>
			)}
		</>
	);
}

/** Every file a sync touched: what failed first, under its reason, then the rest; with `query`, the ones it finds. */
export function RunFiles({
	entry,
	read,
	query,
}: {
	entry: HistoryEntry;
	read: RunFilesRead;
	query: string;
}) {
	if (read.data !== undefined) {
		return <Listed entry={entry} files={read.data} query={query} />;
	}
	if (!read.isError) {
		return <LoadingLine>Reading the files…</LoadingLine>;
	}
	return (
		<>
			{entry.errors.length > 0 && <FailureList failures={entry.errors.map(readFailure)} />}
			<div className="flex items-center gap-3">
				<ErrorLine>Could not read this run's files</ErrorLine>
				<Button variant="outline" size="xs" onClick={() => read.refetch()}>
					Try again
				</Button>
			</div>
		</>
	);
}

/** What an import or an export brought over, by name, after what it could not. */
export function RunItems({ entry, rows }: { entry: HistoryEntry; rows: readonly ChangeRow[] }) {
	const failed = entry.recorded.counts.find(({ op }) => op === "fail")?.n ?? 0;
	return (
		<>
			{entry.errors.length > 0 && (
				<FailureList failures={entry.errors.map(readFailure)} total={failed} />
			)}
			{rows.length > 0 && <Timeline.Rows rows={rows} fold={OPEN_ROWS} />}
		</>
	);
}
