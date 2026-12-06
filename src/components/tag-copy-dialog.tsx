import { useEffect, useRef, useState } from "react";
import { FormFooter, FrameHeading } from "#/components/form-frame.tsx";
import type { TagTarget } from "#/components/tag-editor.tsx";
import { Button } from "#/components/ui/button.tsx";
import { FrameFooterContext } from "#/context/frame-footer.ts";
import { useExitGhost } from "#/lib/exit-ghost.ts";
import { DIALOG_BACKDROP, DIALOG_FRAME, WELL } from "#/lib/page-layout.ts";
import { useTagsRead } from "#/lib/queries.ts";
import type { TagClipboard } from "#/lib/tag-clipboard.ts";
import { TAG_GROUPS } from "#/lib/tag-fields.ts";
import { useGrowFromAction } from "#/lib/use-grow-from-action.ts";
import { cn } from "#/lib/utils.ts";

/** Pick which tags of a song or folder to copy. Tags that differ between its songs can't be copied. */
export function TagCopyDialog({
	target,
	onCopy,
	onClose,
}: {
	target: TagTarget;
	onCopy: (clip: TagClipboard) => void;
	onClose: () => void;
}) {
	const overlay = useExitGhost();
	const view = useTagsRead(target.paths ?? target.path);
	const [picked, setPicked] = useState<Set<string> | null>(null);
	useEffect(() => {
		const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	}, [onClose]);

	const fields = view.data?.fields ?? {};
	const rows = TAG_GROUPS.flatMap((g) => g.fields).filter(
		(f) => (target.isDir ? f.scope === "both" : true) && fields[f.id]?.value,
	);
	// Nothing is ticked until the user picks it.
	const chosen = picked ?? new Set<string>();
	const toggle = (id: string) => {
		const next = new Set(chosen);
		if (!next.delete(id)) {
			next.add(id);
		}
		setPicked(next);
	};
	const copy = () => {
		const values: Record<string, string> = {};
		for (const f of rows) {
			const v = fields[f.id]?.value;
			if (chosen.has(f.id) && v) {
				values[f.id] = v;
			}
		}
		onCopy({ from: target.name, values });
		onClose();
	};

	const frame = useRef<HTMLDivElement>(null);
	useGrowFromAction(frame);

	return (
		// Its own footer stays in the dialog, whatever page or card it was opened from.
		<FrameFooterContext.Provider value={null}>
			<div ref={overlay} className="fixed inset-0 z-50 flex items-center justify-center">
				<div aria-hidden="true" onMouseDown={onClose} className={DIALOG_BACKDROP} />
				<div
					ref={frame}
					role="dialog"
					data-exit
					aria-label="Copy metadata"
					className={cn(
						DIALOG_FRAME,
						"flex max-h-[80vh] w-[28rem] max-w-[calc(100%-2rem)] flex-col p-1",
					)}
				>
					<FrameHeading title="Copy metadata" description={`From ${target.name}`} />
					<div className={cn(WELL, "min-h-0 flex-1 overflow-y-auto px-4 py-2")}>
						{view.isPending && (
							<p className="py-2 text-muted-foreground text-sm">Reading metadata…</p>
						)}
						{view.isSuccess && rows.length === 0 && (
							<p className="py-2 text-muted-foreground text-sm">
								Nothing to copy: no tags are set, or they differ between the songs.
							</p>
						)}
						{rows.map((f) => (
							<label key={f.id} className="flex cursor-pointer items-center gap-3 py-1.5 text-sm">
								<input
									type="checkbox"
									checked={chosen.has(f.id)}
									onChange={() => toggle(f.id)}
									className="size-4 accent-primary"
								/>
								<span className="w-28 shrink-0 text-muted-foreground">{f.label}</span>
								<span className="min-w-0 flex-1 truncate" data-hint={fields[f.id]?.value ?? ""}>
									{fields[f.id]?.value}
								</span>
							</label>
						))}
					</div>
					<FormFooter
						status={
							target.isDir
								? "Song-only fields are left out for a folder"
								: `${chosen.size} selected`
						}
					>
						<Button variant="ghost" onClick={onClose}>
							Cancel
						</Button>
						<Button onClick={copy} disabled={chosen.size === 0}>
							Copy
						</Button>
					</FormFooter>
				</div>
			</div>
		</FrameFooterContext.Provider>
	);
}
