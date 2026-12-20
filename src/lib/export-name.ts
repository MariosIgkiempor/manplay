import { type ExportName, exportNameSchema, type ItemKind } from "#/lib/api.ts";
import type { PageItem } from "#/lib/page-edit.ts";
import { askName } from "#/lib/phone-name.ts";

/** What the field saves: an export name, or `null` to go back to the item's own name. */
export type ExportNameEdit = ExportName | null;

/** Typed text as an export name: empty clears it, text that is not one keeps the field open. */
export function parseExportName(raw: string): string | null {
	if (raw.trim() === "") {
		return "";
	}
	const parsed = exportNameSchema.safeParse(raw);
	return parsed.success ? parsed.data : null;
}

/** The menu entry that sets or changes an export name. */
export const exportNameMenuLabel = (value: ExportName | null) =>
	value === null ? "Export as…" : "Change export name…";

/** What a collection's header needs to show and change its export name. */
export interface ExportNameProp {
	/** Whose name it is, so a sidebar menu can ask for it to be edited. */
	item: PageItem;
	value: ExportName | null;
	/** What it is exported as without one. */
	ownName: string;
	onSave: (name: ExportNameEdit) => void;
}

/** Asks for an export name in a phone's sheet. */
export function askExportName({ value, ownName, onSave }: ExportNameProp): void {
	askName({
		title: "Export as",
		about: "Its name on drives and servers. Empty uses its own name.",
		initial: value ?? "",
		mayBeBlank: true,
		placeholder: ownName,
		parse: parseExportName,
		refusal: "This name is too long",
		onName: (name) => onSave(name === "" ? null : name),
	});
}

/** The header's export name for an item, once the item is known. */
export function exportNameOf(
	kind: ItemKind,
	item: { id: number; exportName: ExportName | null } | undefined,
	ownName: string,
	onSave: (name: ExportNameEdit) => void,
): ExportNameProp | undefined {
	return item === undefined
		? undefined
		: { item: { kind, id: item.id }, value: item.exportName, ownName, onSave };
}
