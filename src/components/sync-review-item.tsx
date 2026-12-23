import { Check, EyeOff, Lock } from "lucide-react";
import type { ReactNode } from "react";
import { Pick } from "#/components/answer.tsx";
import { Change } from "#/components/change.tsx";
import { FileMark, FileOps, FilePath, type FilePick, FileSize } from "#/components/file-ops.tsx";
import { ConflictChoice, MergeTable } from "#/components/sync-incoming.tsx";
import { Button } from "#/components/ui/button.tsx";
import { type ReviewControls, useReview } from "#/context/review-context.ts";
import type { Resolution, SyncAction } from "#/lib/api.ts";
import { TRASH } from "#/lib/platform.ts";
import {
	type IncomingAction,
	ignoreFile,
	isSettled,
	type ThereChoice,
	type ThereFile,
	thereOptions,
} from "#/lib/sync-choices.ts";
import {
	type ReviewFile,
	type ReviewItem,
	reviewFile,
	type SendAction,
	tickable,
} from "#/lib/sync-review-model.ts";
import { mergeDetails, tagDetails } from "#/lib/tag-change.ts";
import { cn } from "#/lib/utils.ts";

/** Whether a change's tick is locked: a merge until settled, a conflict until a copy is chosen. */
function tickLocked(item: ReviewItem, controls: ReviewControls): boolean {
	if (item.side !== "bring") {
		return false;
	}
	return item.action.kind === "conflict"
		? !controls.picked(item.action)
		: !isSettled(item.action, controls.choiceOf(item.action));
}

const actionOf = (f: ReviewFile): SyncAction | null =>
	f.item.side === "there" ? null : f.item.action;

/**
 * The review's files as a plan the user ticks, by the review's controls: a folder's box covers
 * what `tickable` allows, a file only there has its choice instead of a tick.
 */
export function ReviewFiles({
	files,
	children,
}: {
	files: readonly ReviewFile[];
	children: ReactNode;
}) {
	const controls = useReview();
	const pick: FilePick<ReviewFile> = {
		picked: (f) => {
			const a = actionOf(f);
			return a !== null && controls.picked(a);
		},
		toggle: (f) => {
			const a = actionOf(f);
			if (a !== null) {
				controls.toggle(a);
			}
		},
		toggleAll: (fs, on) =>
			controls.toggleAll(
				tickable(
					fs.map((f) => f.item),
					controls.choiceOf,
				),
				on,
			),
		bulk: (f) => tickable([f.item], controls.choiceOf).length > 0,
		locked: (f) => tickLocked(f.item, controls),
	};
	return (
		<FileOps files={files} pick={pick}>
			{children}
		</FileOps>
	);
}

const THERE_WORD: Record<ThereChoice, string> = {
	pull: "Copy here",
	delete: "Delete there",
	leave: "Leave",
};

const BRING_WHAT: Record<IncomingAction["kind"], string> = {
	update: `Edited there. Replaces your file; the old one goes to the ${TRASH}.`,
	merge: "Tags edited on both sides. The merged file goes to both.",
	conflict: "Edited on both sides.",
};

/** Which copy a replace without readable tags leaves on the destination. */
function Verdict({ picked }: { picked: boolean }) {
	return (
		<span
			className={cn(
				"inline-flex items-center gap-1.5 rounded-md px-1.5 py-0.5 text-xs",
				picked ? "bg-primary/15 font-medium text-primary" : "bg-secondary text-muted-foreground",
			)}
		>
			{picked ? <Check className="size-3" /> : <Lock className="size-3" />}
			{picked ? "Yours → remote" : "Remote kept"}
		</span>
	);
}

/** What a send does, under its name: the folder it moves from, or the tags it changes there. */
function SendDetail({ action: a, picked }: { action: SendAction; picked: boolean }) {
	if (a.kind === "move" && a.from) {
		return (
			<span className="block text-muted-foreground text-xs">
				from {a.from.slice(0, -1).join("/") || "(top level)"}
				{a.note && <span className="block text-warning">{a.note}</span>}
			</span>
		);
	}
	if (a.kind === "replace") {
		return (
			<span className="mt-1 block space-y-1">
				{a.note && <span className="block text-warning text-xs">{a.note}</span>}
				{a.tags ? <Change.Details details={tagDetails(a.tags)} /> : <Verdict picked={picked} />}
			</span>
		);
	}
	return a.note ? <span className="block text-muted-foreground text-xs">{a.note}</span> : null;
}

/**
 * The choice that settles a file both sides edited: for a merge, its settled tags as pills and
 * each tag both sides edited; for a conflict, which copy stays. `theirs` names the other copy.
 */
export function Settle({ action, theirs }: { action: IncomingAction; theirs?: string }) {
	const controls = useReview();
	const choice = controls.choiceOf(action);
	const resolve = (next: Resolution) => controls.resolve(action, next);
	if (action.kind === "conflict") {
		return <ConflictChoice action={action} choice={choice} theirs={theirs} onChoose={resolve} />;
	}
	const fields = action.merge ?? [];
	const open = fields.filter((f) => f.side === null);
	return (
		<>
			<Change.Details details={mergeDetails(fields, choice)} />
			{open.length > 0 && (
				<MergeTable fields={open} choice={choice} theirs={theirs} onChoose={resolve} />
			)}
		</>
	);
}

/** What an edit on the destination does to the library, with its pills or choices. */
function BringDetail({ action }: { action: IncomingAction }) {
	return (
		<span className="mt-0.5 block space-y-1.5">
			<span
				className={cn(
					"block text-xs",
					action.kind === "update" ? "text-muted-foreground" : "text-warning",
				)}
			>
				{action.kind === "conflict" && action.note
					? `${BRING_WHAT.conflict} ${action.note}.`
					: BRING_WHAT[action.kind]}
			</span>
			{action.kind === "update" ? (
				action.tags && <Change.Details details={tagDetails(action.tags)} />
			) : (
				<Settle action={action} />
			)}
		</span>
	);
}

/** A file only on the destination: outlined, with its choice and a press that ignores it. */
function ThereRow({ file }: { file: ThereFile }) {
	const controls = useReview();
	const choice = controls.there(file);
	return (
		<div className="min-w-0 text-sm">
			<div className="flex items-center gap-2">
				<span className="w-3.5 shrink-0" />
				<FileMark className="font-mono" />
				<span
					className={cn(
						"min-w-0 flex-1 break-words rounded-sm outline-1 outline-border outline-dashed outline-offset-2",
						choice === "delete" && "text-muted-foreground line-through",
					)}
					data-hint="Only there"
				>
					<FilePath nameOnly />
				</span>
				<FileSize />
				<Pick
					label={`What to do with ${file.key}`}
					value={choice}
					onPick={(c) => controls.chooseThere([file], c)}
				>
					{thereOptions(file).map((c) => (
						<Pick.Side key={c} value={c}>
							{THERE_WORD[c]}
						</Pick.Side>
					))}
				</Pick>
				<Button
					variant="ghost"
					size="icon-xs"
					aria-label={`Ignore ${file.key}`}
					data-hint="Ignore: stop offering it. Undo under Ignored."
					onClick={() => controls.ignore([ignoreFile(file)])}
				>
					<EyeOff />
				</Button>
			</div>
			{file.note && <span className="block pl-11 text-muted-foreground text-xs">{file.note}</span>}
		</div>
	);
}

/** A change that runs when ticked: the tick, the sign, the name, and what the change does. */
function TickedRow({ item }: { item: ReviewItem & { side: "send" | "bring" } }) {
	const picked = useReview().picked(item.action);
	return (
		<div className="min-w-0 text-sm">
			{/* biome-ignore lint/a11y/noLabelWithoutControl: FileOps.Tick is the control */}
			<label
				className={cn(
					"flex cursor-pointer items-center gap-2 transition-opacity has-disabled:cursor-default",
					!picked && "opacity-45",
				)}
			>
				<FileOps.Tick />
				<FileMark className="font-mono" />
				<FilePath nameOnly className="flex-1" />
				<FileSize />
			</label>
			<div className={cn("pl-11", !picked && item.side === "send" && "opacity-60")}>
				{item.side === "send" ? (
					<SendDetail action={item.action} picked={picked} />
				) : (
					<BringDetail action={item.action} />
				)}
			</div>
		</div>
	);
}

/**
 * One file of the review: a change with its tick, or a file only on the destination with its
 * choice. Reads the destination's controls from `ReviewContext`.
 */
export function ItemRow({ item }: { item: ReviewItem }) {
	const { there } = useReview();
	return (
		<FileOps.Row file={reviewFile(item, there)}>
			{item.side === "there" ? <ThereRow file={item.file} /> : <TickedRow item={item} />}
		</FileOps.Row>
	);
}
