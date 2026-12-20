import {
	ArrowRight,
	ArrowUp,
	CircleX,
	FileDown,
	GitMerge,
	Move,
	RefreshCw,
	Trash2,
} from "lucide-react";
import { LoadingLine } from "#/components/page.tsx";
import { SearchField } from "#/components/ui/search-field.tsx";
import type { RunFile } from "#/lib/api.ts";
import { foldText } from "#/lib/compare-text.ts";
import { formatBytes } from "#/lib/format.ts";
import { useSyncRunFiles } from "#/lib/queries.ts";
import { useScreenState } from "#/lib/screen-memory.ts";
import { cn } from "#/lib/utils.ts";

/** What a run did to a file, in a word, and its mark. */
const KIND: Record<
	RunFile["kind"],
	{ label: string; failed: string; Icon: typeof ArrowUp; tone: string }
> = {
	upload: { label: "Uploaded", failed: "Upload failed", Icon: ArrowUp, tone: "text-success" },
	replace: { label: "Replaced", failed: "Replace failed", Icon: RefreshCw, tone: "text-success" },
	move: { label: "Moved", failed: "Move failed", Icon: Move, tone: "text-success" },
	update: {
		label: "Brought into the library",
		failed: "Bringing in failed",
		Icon: FileDown,
		tone: "text-success",
	},
	merge: { label: "Tags merged", failed: "Merge failed", Icon: GitMerge, tone: "text-success" },
	delete: { label: "Removed", failed: "Removal failed", Icon: Trash2, tone: "text-destructive" },
	sidecar: {
		label: "macOS ._ file removed",
		failed: "._ removal failed",
		Icon: Trash2,
		tone: "text-muted-foreground",
	},
	conflict: { label: "Left alone", failed: "Left alone", Icon: CircleX, tone: "text-warning" },
};

/** Rows shown before the list scrolls inside itself. */
const LIST_HEIGHT = "max-h-80";

function FileRow({ file }: { file: RunFile }) {
	const failed = file.error !== null;
	const { label, failed: failedLabel, Icon, tone } = KIND[file.kind];
	return (
		<li className="flex min-w-0 items-baseline gap-2 py-0.5 text-sm">
			{failed ? (
				<CircleX aria-hidden="true" className="size-3 shrink-0 translate-y-0.5 text-destructive" />
			) : (
				<Icon aria-hidden="true" className={cn("size-3 shrink-0 translate-y-0.5", tone)} />
			)}
			<span className="w-36 shrink-0 truncate text-muted-foreground text-xs">
				{failed ? failedLabel : label}
			</span>
			<span className="min-w-0 flex-1 truncate" data-hint={file.path}>
				{file.from !== null && (
					<>
						<span className="text-muted-foreground">{file.from}</span>
						<ArrowRight aria-hidden="true" className="mx-1 inline size-3 text-muted-foreground" />
					</>
				)}
				{file.path}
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
				<span className="font-medium text-xs">
					{files.data.length === 1 ? "1 file" : `${files.data.length.toLocaleString()} files`}
				</span>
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
