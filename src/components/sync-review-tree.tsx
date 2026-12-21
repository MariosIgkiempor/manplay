import { ChevronRight, Folder } from "lucide-react";
import { type CSSProperties, useState } from "react";
import { Change, OpMark } from "#/components/change.tsx";
import { FileOps } from "#/components/file-ops.tsx";
import { ItemRow, ReviewFiles } from "#/components/sync-review-item.tsx";
import { Fold, useFold } from "#/components/ui/fold.tsx";
import { useReview } from "#/context/review-context.ts";
import type { TargetPlan } from "#/lib/api.ts";
import {
	buildTree,
	itemKey,
	itemsUnder,
	type ReviewItem,
	reviewFile,
	type TreeEntry,
	type TreeFolder,
	type TreeRow,
	treeRows,
} from "#/lib/sync-review-model.ts";
import { cn } from "#/lib/utils.ts";

const ROWS_PER_PAGE = 300;

const indent = (depth: number): CSSProperties => ({
	paddingLeft: `calc(var(--diff-inset) + ${depth * 1.125}rem)`,
});

/** A moved file in the folder it leaves: its name, and the folder it left for. */
function Ghost({ entry }: { entry: TreeEntry & { ghost: true } }) {
	const a = entry.item.action;
	const from = a.from ?? a.rel;
	return (
		<div className="flex items-center gap-2 text-sm">
			<span className="w-3.5 shrink-0" />
			<OpMark op="move" className="font-mono" />
			<span className="min-w-0 flex-1">
				<Change.Path field={from.at(-1) ?? ""} was={from} now={a.rel} />
			</span>
		</div>
	);
}

function FolderRow({
	folder,
	depth,
	open,
	onFold,
}: {
	folder: TreeFolder;
	depth: number;
	open: boolean;
	onFold: () => void;
}) {
	const { there } = useReview();
	return (
		<FileOps.Group
			files={itemsUnder(folder).map((i) => reviewFile(i, there))}
			label={`Tick all in ${folder.path}`}
			className="min-h-8 pr-[var(--diff-inset)] text-sm hover:bg-muted/50"
			style={indent(depth)}
		>
			<button
				type="button"
				aria-expanded={open}
				aria-label={`${open ? "Fold" : "Unfold"} ${folder.path}`}
				onClick={onFold}
				className="flex min-w-0 flex-1 items-center gap-1.5 self-stretch rounded-sm text-left outline-none focus-visible:ring-2 focus-visible:ring-ring/60"
			>
				<ChevronRight
					className={cn(
						"size-3.5 shrink-0 text-muted-foreground transition-transform motion-reduce:transition-none",
						open && "rotate-90",
					)}
				/>
				<Folder className="size-4 shrink-0 text-muted-foreground" />
				<span className="min-w-0 break-words font-medium">{folder.name}</span>
			</button>
		</FileOps.Group>
	);
}

function Line({ row, onFold }: { row: TreeRow; onFold: (path: string) => void }) {
	if (row.type === "folder") {
		return (
			<FolderRow
				folder={row.folder}
				depth={row.depth}
				open={row.open}
				onFold={() => onFold(row.folder.path)}
			/>
		);
	}
	if (row.type === "unchanged") {
		return (
			<p
				className="py-1 pr-[var(--diff-inset)] text-muted-foreground text-xs italic"
				style={indent(row.depth)}
			>
				<span className="ml-11">
					{row.count.toLocaleString()} unchanged {row.count === 1 ? "file" : "files"}
				</span>
			</p>
		);
	}
	const e = row.entry;
	return (
		<div className="py-1 pr-[var(--diff-inset)] hover:bg-muted/50" style={indent(row.depth)}>
			{e.ghost ? <Ghost entry={e} /> : <ItemRow item={e.item} />}
		</div>
	);
}

const rowKey = (row: TreeRow): string => {
	if (row.type === "entry") {
		return `${row.entry.ghost ? "ghost" : "file"}:${itemKey(row.entry.item)}`;
	}
	return `${row.type}:${row.type === "folder" ? row.folder.path : row.path}`;
};

/**
 * The destination's folders as they will look after the sync. Each folder shows what happens
 * under it and folds; a moved file shows at its new path and, struck through, at its old one.
 * Files only on the destination are outlined, with their choice inline. Reads the destination's
 * controls from `ReviewContext`.
 */
export function FolderTree({
	items,
	folders,
	showUnchanged,
}: {
	items: readonly ReviewItem[];
	folders: TargetPlan["folders"];
	showUnchanged: boolean;
}) {
	const { there } = useReview();
	const [closed, setClosed] = useState<ReadonlySet<string>>(new Set());
	const rows = useFold(treeRows(buildTree(items, folders, showUnchanged), closed, showUnchanged), {
		first: ROWS_PER_PAGE,
		page: ROWS_PER_PAGE,
	});
	const fold = (path: string) =>
		setClosed((s) => {
			const next = new Set(s);
			if (!next.delete(path)) {
				next.add(path);
			}
			return next;
		});
	return (
		<ReviewFiles files={items.map((i) => reviewFile(i, there))}>
			<div className="py-2">
				{rows.items.map((row) => (
					<Line key={rowKey(row)} row={row} onFold={fold} />
				))}
				{rows.shown + rows.hidden === 0 && (
					<p className="px-[var(--diff-inset)] py-3 text-muted-foreground text-sm">
						Nothing changes there.
					</p>
				)}
				<Fold.More fold={rows} className="mx-[var(--diff-inset)] my-2" />
			</div>
		</ReviewFiles>
	);
}
