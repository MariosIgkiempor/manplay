import { InlineInput } from "#/components/inline-edit.tsx";
import type { ExportName } from "#/lib/api.ts";
import { type ExportNameEdit, parseExportName } from "#/lib/export-name.ts";

/**
 * "Exports as 01 Warm-up" among a collection's figures, while it has an export name or it is
 * being set (from the header's ⋯). Pressing the name edits it; emptying it goes back to the
 * item's own name.
 */
export function ExportNameField({
	value,
	ownName,
	editing,
	onEdit,
	onDone,
	onSave,
}: {
	value: ExportName | null;
	/** What it is exported as without one. */
	ownName: string;
	editing: boolean;
	onEdit: () => void;
	onDone: () => void;
	onSave: (name: ExportNameEdit) => void;
}) {
	if (!editing && value === null) {
		return null;
	}
	if (editing) {
		return (
			<span className="inline-flex min-w-0 shrink items-center gap-1.5">
				<span className="shrink-0">Exports as</span>
				<InlineInput
					initial={value ?? ""}
					label="Export name"
					placeholder={ownName}
					parse={parseExportName}
					onCancel={onDone}
					onCommit={(text) => {
						onDone();
						onSave(text === "" ? null : text);
					}}
					// The figures clip what spills out of their line, so no outer ring here.
					className="h-6 w-48 min-w-24 shrink px-1.5 ring-0"
				/>
			</span>
		);
	}
	return (
		<button
			type="button"
			data-hint={`Its name on drives and servers, in place of “${ownName}”`}
			className="group/export min-w-0 truncate rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring/60"
			onClick={onEdit}
		>
			Exports as{" "}
			<span className="text-foreground underline decoration-transparent underline-offset-2 transition-colors group-hover/export:decoration-current">
				{value}
			</span>
		</button>
	);
}
