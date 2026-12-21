import { Change, OpMark } from "#/components/change.tsx";
import { LoadingLine } from "#/components/page.tsx";
import { SearchField } from "#/components/ui/search-field.tsx";
import type { RunFile } from "#/lib/api.ts";
import { foldText } from "#/lib/compare-text.ts";
import { countOf, formatBytes } from "#/lib/format.ts";
import type { Op } from "#/lib/ops.ts";
import { useSyncRunFiles } from "#/lib/queries.ts";
import { useScreenState } from "#/lib/screen-memory.ts";
import { cn } from "#/lib/utils.ts";

/** What a run did to a file: its op, and its words when it went well and when it failed. */
const KIND: Record<RunFile["kind"], { op: Op; label: string; failed: string }> = {
	upload: { op: "upload", label: "Uploaded", failed: "Upload failed" },
	replace: { op: "replace", label: "Replaced", failed: "Replace failed" },
	move: { op: "move", label: "Moved", failed: "Move failed" },
	update: { op: "download", label: "Brought into the library", failed: "Bringing in failed" },
	merge: { op: "change", label: "Tags merged", failed: "Merge failed" },
	delete: { op: "remove", label: "Removed", failed: "Removal failed" },
	sidecar: { op: "remove", label: "macOS ._ file removed", failed: "._ removal failed" },
	conflict: { op: "wait", label: "Left alone", failed: "Left alone" },
};

/** Rows shown before the list scrolls inside itself. */
const LIST_HEIGHT = "max-h-80";

function FileRow({ file }: { file: RunFile }) {
	const failed = file.error !== null;
	const { op, label, failed: failedLabel } = KIND[file.kind];
	return (
		<li className="flex min-w-0 items-baseline gap-2 py-0.5 text-sm">
			<OpMark op={failed ? "fail" : op} />
			<span className="w-36 shrink-0 truncate text-muted-foreground text-xs">
				{failed ? failedLabel : label}
			</span>
			<span className="min-w-0 flex-1 truncate" data-hint={file.path}>
				{file.from === null ? (
					file.path
				) : (
					<Change.Path was={file.from} now={file.path}>
						{(path) => path.join("/")}
					</Change.Path>
				)}
				{failed && <span className="text-destructive"> · {file.error}</span>}
			</span>
			{file.size !== null && (
				<span className="shrink-0 text-muted-foreground text-xs tabular-nums">
					{formatBytes(file.size)}
				</span>
			)}
		</li>
	);
}

/** Every file a sync run touched: what it did to each, failures first, with a search. */
export function RunFiles({ runId }: { runId: number }) {
	const files = useSyncRunFiles(runId);
	const [query, setQuery] = useScreenState(`run-${runId}-search`, "");
	if (!files.data) {
		return files.isError ? null : <LoadingLine>Reading the run's files…</LoadingLine>;
	}
	if (files.data.length === 0) {
		return null;
	}
	const needle = foldText(query.trim());
	const shown = files.data
		.filter((f) => needle === "" || foldText(`${f.from ?? ""} ${f.path}`).includes(needle))
		.sort((a, b) => Number(b.error !== null) - Number(a.error !== null));
	return (
		<div className="space-y-2">
			<div className="flex items-center gap-3">
				<span className="font-medium text-xs">{countOf(files.data.length, "file")}</span>
				{files.data.length > 10 && (
					<SearchField
						value={query}
						onChange={setQuery}
						placeholder="Find a file"
						pageSearch={false}
					/>
				)}
			</div>
			<ul className={cn(LIST_HEIGHT, "overflow-auto")}>
				{shown.map((file) => (
					<FileRow key={file.n} file={file} />
				))}
			</ul>
		</div>
	);
}
