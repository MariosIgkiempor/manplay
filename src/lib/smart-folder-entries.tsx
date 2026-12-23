import { Layers, PencilLine, Trash2 } from "lucide-react";
import type { MenuEntry } from "#/components/menu.tsx";
import { smartFolderNameSchema } from "#/lib/api.ts";
import { askConfirm } from "#/lib/confirm.ts";
import type { SmartFolderRowNode } from "#/lib/smart-rows.ts";

/** A folder's name as typed, or null for one it cannot have. */
export const parseFolderName = (raw: string) => smartFolderNameSchema.safeParse(raw).data ?? null;

/** What a field says when `parseFolderName` takes nothing of what was typed. */
export const FOLDER_NAME_REFUSAL = "Folder names can be at most 80 characters";

/**
 * What can be done to a folder of smart playlists, wherever its row is: in the sidebar, and on a
 * phone. `remove` runs once the person has said yes.
 */
export function smartFolderEntries(
	node: SmartFolderRowNode,
	{
		rename,
		groupBy,
		remove,
	}: { rename: () => void; groupBy: () => void; remove: () => void | Promise<void> },
): MenuEntry[] {
	return [
		{ label: "Rename", icon: <PencilLine />, onSelect: rename },
		node.kind.kind === "grouped" && {
			label: "Group by…",
			icon: <Layers />,
			onSelect: groupBy,
		},
		"separator",
		{
			label: "Delete folder…",
			icon: <Trash2 />,
			destructive: true,
			onSelect: async () => {
				const sure = await askConfirm({
					title: `Delete folder “${node.name}”?`,
					lines: [
						node.kind.kind === "grouped"
							? "The playlists it shows go with it. Songs and tags stay."
							: "Its smart playlists stay.",
					],
					confirmLabel: "Delete folder",
					destructive: true,
				});
				if (sure) {
					await remove();
				}
				return sure;
			},
		},
	];
}
