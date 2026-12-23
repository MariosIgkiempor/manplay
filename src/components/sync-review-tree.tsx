import { ChevronRight, Folder } from "lucide-react";
import { type CSSProperties, type ReactNode, useState } from "react";
import { FileOps, type FilePick } from "#/components/file-ops.tsx";
import { ReviewRow } from "#/components/sync-review-item.tsx";
import { Timeline } from "#/components/timeline.tsx";
import { Fold, useFold } from "#/components/ui/fold.tsx";
import { useReview } from "#/context/review-context.ts";
import type { SyncAction, TargetPlan } from "#/lib/api.ts";
import { useListMotion } from "#/lib/list-motion.ts";
import { leftBehindRow } from "#/lib/review-rows.ts";
import {
	buildTree,
	itemKey,
	itemsUnder,
	type ReviewFile,
	type ReviewItem,
	reviewFile,
	type TreeFolder,
	type TreeRow,
	tickable,
	treeRows,
} from "#/lib/sync-review-model.ts";
import { cn } from "#/lib/utils.ts";

const ROWS_PER_PAGE = 300;

const indent = (depth: number): CSSProperties => ({
	paddingLeft: `calc(var(--diff-inset) + ${depth * 1.125}rem)`,
});

const actionOf = ({ item }: ReviewFile): SyncAction | null =>
	item.side === "there" ? null : item.action;

/** The review's files as a plan the user ticks a folder at a time, as far as `tickable` allows. */
function ReviewFiles({ files, children }: { files: readonly ReviewFile[]; children: ReactNode }) {
	const { picked, toggle, toggleAll, choiceOf } = useReview();
	const pick: FilePick<ReviewFile> = {
		picked: (file) => {
			const action = actionOf(file);
			return action !== null && picked(action);
		},
		toggle: (file) => {
			const action = actionOf(file);
			if (action !== null) {
				toggle(action);
			}
		},
		toggleAll: (under, on) =>
			toggleAll(
				tickable(
					under.map((file) => file.item),
					choiceOf,
				),
				on,
			),
		bulk: (file) => tickable([file.item], choiceOf).length > 0,
	};
	return (
		<FileOps files={files} pick={pick}>
			{children}
		</FileOps>
	);
}

/** A moved file in the folder it leaves: its name, and where it goes. */
function LeftBehind({
	item,
	style,
}: {
	item: ReviewItem & { side: "send" };
	style: CSSProperties;
}) {
	return (
		<Timeline.Row
			row={leftBehindRow(item)}
			tick={null}
			off={!useReview().picked(item.action)}
			style={style}
		/>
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
	const controls = useReview();
	return (
		<FileOps.Group
			files={itemsUnder(folder).map((i) => reviewFile(i, controls))}
			label={`Select all in ${folder.path}`}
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
			<li>
				<FolderRow
					folder={row.folder}
					depth={row.depth}
					open={row.open}
					onFold={() => onFold(row.folder.path)}
				/>
			</li>
		);
	}
	const style = { ...indent(row.depth), paddingRight: "var(--diff-inset)" };
	if (row.type === "unchanged") {
		return (
			<li className="py-1 text-muted-foreground text-xs" style={style}>
				<span className="ml-11">
					{row.count.toLocaleString()} unchanged {row.count === 1 ? "file" : "files"}
				</span>
			</li>
		);
	}
	const { entry } = row;
	return entry.ghost ? (
		<LeftBehind item={entry.item} style={style} />
	) : (
		<ReviewRow item={entry.item} style={style} />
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
 * under it and folds; a moved file shows at its new path and at its old one. Files only on the
 * destination have their choice in their row. Reads the destination's controls from
 * `ReviewContext`.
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
	const controls = useReview();
	const moveRows = useListMotion();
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
		<ReviewFiles files={items.map((i) => reviewFile(i, controls))}>
			<div ref={moveRows} className="py-2">
				<Timeline.List>
					{rows.items.map((row) => (
						<Line key={rowKey(row)} row={row} onFold={fold} />
					))}
				</Timeline.List>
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
