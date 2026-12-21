import { useState } from "react";
import { LibraryWideLabel } from "#/components/library-wide.tsx";
import { NameTemplates } from "#/components/name-templates.tsx";
import { FieldRow, Group } from "#/components/screen.tsx";
import { GrowPopover } from "#/components/ui/grow-popover.tsx";
import { Switch } from "#/components/ui/switch.tsx";
import { countOf } from "#/lib/format.ts";
import { useExportEmoji } from "#/lib/use-export-emoji.ts";
import { useNameTemplates } from "#/lib/use-smart.ts";

/** The name templates smart playlists can be named after, edited in a card grown from the row. */
export function NameTemplatesRow() {
	const [open, setOpen] = useState(false);
	const templates = useNameTemplates().data ?? [];
	return (
		<FieldRow
			label={<LibraryWideLabel>Smart playlist name templates</LibraryWideLabel>}
			description={templates.length > 0 ? countOf(templates.length, "template") : undefined}
			align="center"
		>
			<GrowPopover label="Edit" title="Name templates" open={open} onOpenChange={setOpen}>
				{open && <NameTemplates onDone={() => setOpen(false)} />}
			</GrowPopover>
		</FieldRow>
	);
}

/** Whether exports to drives, rekordbox and servers name tags by their emoji. */
export function ExportEmojiRow() {
	const emoji = useExportEmoji();
	return (
		<FieldRow
			label={<LibraryWideLabel>Emoji icons in exported names</LibraryWideLabel>}
			align="center"
		>
			{emoji.on !== undefined && (
				<Switch label="Emoji icons in exported names" checked={emoji.on} onChange={emoji.set} />
			)}
		</FieldRow>
	);
}

/** How smart playlists and exported lists are named. */
export function NameSettings() {
	return (
		<Group title="Names">
			<NameTemplatesRow />
			<ExportEmojiRow />
		</Group>
	);
}
