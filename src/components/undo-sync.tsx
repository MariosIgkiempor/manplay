import type { ReactNode } from "react";
import { ErrorLine } from "#/components/page.tsx";
import { ConfirmButton } from "#/components/ui/confirm-button.tsx";
import type { LibraryChangeBatch } from "#/lib/api.ts";
import { countOf } from "#/lib/format.ts";
import { useUndoLibraryChanges } from "#/lib/queries.ts";

/**
 * Taking back what one sync brought in, the same wherever that sync is shown: `action` for the
 * end of its head, `note` for under its rows. Neither is there without a sync that can be undone.
 */
export function useUndoSync(sync: LibraryChangeBatch | undefined): {
	action: ReactNode;
	note: ReactNode;
} {
	const undo = useUndoLibraryChanges();
	if (sync === undefined) {
		return { action: null, note: null };
	}
	const left = undo.data?.skipped ?? 0;
	return {
		action: sync.undone ? (
			<span className="text-muted-foreground text-xs">Undone</span>
		) : (
			<ConfirmButton
				size="xs"
				variant="outline"
				className="max-sm:h-11 max-sm:px-3.5 max-sm:text-sm"
				disabled={undo.isPending}
				confirmLabel="Undo for everyone"
				consequence="On every device. Later edits stay."
				onConfirm={() => undo.mutate(sync.id)}
			>
				Undo
			</ConfirmButton>
		),
		note: (
			<>
				{left > 0 && (
					<p className="text-muted-foreground text-xs">
						{countOf(left, "change")} left as {left === 1 ? "it is" : "they are"}.
					</p>
				)}
				{undo.isError && <ErrorLine>{String(undo.error)}</ErrorLine>}
			</>
		),
	};
}
