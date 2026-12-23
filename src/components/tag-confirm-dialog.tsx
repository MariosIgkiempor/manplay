import { useQueries } from "@tanstack/react-query";
import { ChevronRight } from "lucide-react";
import { useEffect, useMemo, useRef } from "react";
import { Change } from "#/components/change.tsx";
import { FormFooter, FrameHeading } from "#/components/form-frame.tsx";
import { ErrorLine } from "#/components/page.tsx";
import { Button } from "#/components/ui/button.tsx";
import { FrameFooterContext } from "#/context/frame-footer.ts";
import { tagsPreview } from "#/lib/api.ts";
import { useExitGhost } from "#/lib/exit-ghost.ts";
import { countOf } from "#/lib/format.ts";
import { useModalKeys } from "#/lib/keys.ts";
import { DIALOG_BACKDROP, DIALOG_FRAME, ROWS, WELL } from "#/lib/page-layout.ts";
import { keyLabel } from "#/lib/platform.ts";
import { tagDetails, tagValueChange } from "#/lib/tag-change.ts";
import { type FieldSummary, type FileChanges, summarize } from "#/lib/tag-preview.ts";
import { useGrowFromAction } from "#/lib/use-grow-from-action.ts";
import type { TagConfirmRequest } from "#/lib/use-tag-confirm.tsx";
import { cn } from "#/lib/utils.ts";

const MAX_FILES = 60;
const fileName = (path: string) => path.split(/[\\/]/).pop() ?? path;
const parentName = (path: string) => path.split(/[\\/]/).slice(-3, -1).join(" / ");
const songs = (n: number) => `${n} ${n === 1 ? "song" : "songs"}`;

export function TagConfirmDialog({
	req,
	onDone,
}: {
	req: TagConfirmRequest;
	onDone: (ok: boolean) => void;
}) {
	const overlay = useExitGhost();
	const previews = useQueries({
		queries: req.items.map((i) => ({
			queryKey: ["tags-preview", i.path, i.edits],
			queryFn: () => tagsPreview(i.path, i.edits),
			gcTime: 0,
		})),
	});
	const loading = previews.some((p) => p.isPending);
	const failed = previews.find((p) => p.isError);
	const total = previews.reduce((n, p) => n + (p.data?.total ?? 0), 0);
	const files: FileChanges[] = useMemo(
		() => previews.flatMap((p) => p.data?.files ?? []),
		[previews],
	);
	const rows = useMemo(() => summarize(files), [files]);
	const ready = !loading && !failed && files.length > 0;
	const applyRef = useRef<HTMLButtonElement>(null);

	useModalKeys("tag changes", (e) => {
		if (e.key === "Escape") {
			onDone(false);
			return true;
		}
		if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && ready) {
			onDone(true);
			return true;
		}
		return false;
	});
	// Land on Apply once there is something to apply, so Enter confirms.
	useEffect(() => {
		if (ready) {
			applyRef.current?.focus();
		}
	}, [ready]);

	const frame = useRef<HTMLDivElement>(null);
	useGrowFromAction(frame);

	return (
		// Its own footer stays in the dialog, whatever page or card it was opened from.
		<FrameFooterContext.Provider value={null}>
			<div ref={overlay} className="fixed inset-0 z-50 flex items-center justify-center">
				<div aria-hidden="true" onMouseDown={() => onDone(false)} className={DIALOG_BACKDROP} />
				<div
					ref={frame}
					role="dialog"
					data-exit
					aria-modal="true"
					aria-label={req.title}
					className={cn(
						DIALOG_FRAME,
						"flex max-h-[85vh] w-[38rem] max-w-[calc(100%-2rem)] flex-col overflow-hidden p-1",
					)}
				>
					<FrameHeading title={req.title} description={req.subtitle} />
					<div className={cn(WELL, "min-h-0 flex-1 space-y-4 overflow-y-auto px-4 py-4 text-sm")}>
						<Body loading={loading} error={failed?.error} rows={rows} files={files} />
					</div>
					<FormFooter
						status={
							loading
								? "Checking songs…"
								: `${files.length} of ${songs(total)} will change${files.length < total ? `, ${total - files.length} already match` : ""}`
						}
					>
						<Button variant="ghost" onClick={() => onDone(false)}>
							Cancel
						</Button>
						<Button ref={applyRef} onClick={() => onDone(true)} disabled={!ready}>
							{ready ? `Apply to ${songs(files.length)}` : "Apply"}
							<kbd className="ml-1 rounded-md bg-primary-foreground/20 px-1 font-sans text-xs">
								{keyLabel("⌘↵")}
							</kbd>
						</Button>
					</FormFooter>
				</div>
			</div>
		</FrameFooterContext.Provider>
	);
}

function Body({
	loading,
	error,
	rows,
	files,
}: {
	loading: boolean;
	error: unknown;
	rows: FieldSummary[];
	files: FileChanges[];
}) {
	if (error) {
		return <ErrorLine>{String(error)}</ErrorLine>;
	}
	if (loading) {
		return (
			<div className="space-y-2" aria-busy="true">
				{[0, 1].map((n) => (
					<div
						key={n}
						className="h-16 animate-pulse rounded-lg bg-muted motion-reduce:animate-none"
					/>
				))}
			</div>
		);
	}
	if (files.length === 0) {
		return (
			<p className="py-6 text-center text-muted-foreground">
				Nothing to change. These songs already have these tags.
			</p>
		);
	}
	return (
		<>
			<Change.Details className="gap-y-2">
				{rows.map((row) => (
					<SummaryLine key={row.field} row={row} />
				))}
			</Change.Details>
			<PerFile files={files} />
		</>
	);
}

/** Old values of a field listed before the rest becomes a count. */
const OLD_SHOWN = 3;

/** One field that changes: each value it had, how many songs had it, and what they all get. */
function SummaryLine({ row }: { row: FieldSummary }) {
	const changes = row.was.flatMap(({ value, count }) => {
		const change = tagValueChange(row.field, value, row.to);
		return change === null ? [] : [{ change, count, key: value ?? "" }];
	});
	return (
		<Change.Field label={row.label}>
			<span className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
				{changes.slice(0, OLD_SHOWN).map(({ change, count, key }) => (
					<span key={key} className="min-w-0">
						<Change.Value change={change} />
						{changes.length > 1 && (
							<span className="ml-1 text-muted-foreground text-xs">×{count}</span>
						)}
					</span>
				))}
				{changes.length > OLD_SHOWN && (
					<span className="text-muted-foreground text-xs">+{changes.length - OLD_SHOWN}</span>
				)}
			</span>
		</Change.Field>
	);
}

function PerFile({ files }: { files: FileChanges[] }) {
	return (
		<details className="group">
			<summary className="flex cursor-pointer list-none items-center gap-1.5 text-muted-foreground text-xs hover:text-foreground [&::-webkit-details-marker]:hidden">
				<ChevronRight className="size-3.5 transition-transform group-open:rotate-90" />
				Changes per song
			</summary>
			<ul className={`${ROWS} mt-2`}>
				{files.slice(0, MAX_FILES).map((f) => (
					<li key={f.path} className="px-3 py-2 text-xs">
						<div className="flex items-baseline gap-2">
							<span className="truncate font-medium" data-hint={f.path}>
								{fileName(f.path)}
							</span>
							<span className="ml-auto shrink-0 truncate text-muted-foreground">
								{parentName(f.path)}
							</span>
						</div>
						<div className="mt-1.5">
							<Change.Details details={tagDetails(f.changes)} />
						</div>
					</li>
				))}
				{files.length > MAX_FILES && (
					<li className="px-3 py-2 text-muted-foreground text-xs">
						and {countOf(files.length - MAX_FILES, "more song")}
					</li>
				)}
			</ul>
		</details>
	);
}
