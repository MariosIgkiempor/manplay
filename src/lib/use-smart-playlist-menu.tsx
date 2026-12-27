import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { FileOutput, PencilLine, Play, Sparkles, Trash2 } from "lucide-react";
import { useState } from "react";
import { ConfirmDialog } from "#/components/confirm-dialog.tsx";
import type { ShareableFolder, ShareableItem } from "#/components/item-sharing.tsx";
import type { MenuEntry } from "#/components/menu.tsx";
import { useRowMatch } from "#/components/sidebar-row.ts";
import { Fact, Facts } from "#/components/ui/facts.tsx";
import { useLeavePage } from "#/context/phone-nav.ts";
import { usePlayer } from "#/context/player-context.ts";
import { useSayFailed } from "#/context/undo-context.ts";
import { useActionState } from "#/lib/action-state.ts";
import {
	deleteSmartPlaylist,
	type SmartListing,
	type SmartRules,
	saveSmartPlaylist,
	smartPlaylistPreview,
	type Track,
} from "#/lib/api.ts";
import { exportNameMenuLabel } from "#/lib/export-name.ts";
import { askPageEdit } from "#/lib/page-edit.ts";
import type { SmartListKey } from "#/lib/smart-rows.ts";
import { useItemSharing } from "#/lib/use-item-sharing.tsx";
import { refreshSmart, useSaveAsSmartPlaylist, useSmartPlaylists } from "#/lib/use-smart.ts";

export const shareableSmart = (p: SmartListing): ShareableItem => ({
	kind: "smart_playlist",
	id: p.id,
	name: p.name,
	scope: p.scope ?? "shared",
});

/** Makes a smart playlist of one's own of the rules a "Group by" folder worked out. */
export function useSaveAsEntry() {
	const saveAs = useSaveAsSmartPlaylist();
	return (rules: SmartRules) => ({
		label: "Save as smart playlist",
		icon: <Sparkles />,
		onSelect: () => saveAs.mutate(rules),
	});
}

function openRowKey(openId: number | null, computed: false | { key: string }): SmartListKey | null {
	if (openId !== null) {
		return `smart:${openId}`;
	}
	return computed ? `computed:${computed.key}` : null;
}

/**
 * The smart playlists and what can be done to each, for every list of them: the sidebar and the
 * phone's Playlists tab. With `onRename` the menu also plays and renames, as a list whose rows
 * have no page beside them needs. Render `dialogs` once.
 */
export function useSmartPlaylistMenu({ onRename }: { onRename?: (p: SmartListing) => void } = {}) {
	const queryClient = useQueryClient();
	const navigate = useNavigate();
	const player = usePlayer();
	const matchRoute = useRowMatch();
	const leavePage = useLeavePage();
	const list = useSmartPlaylists();
	const sharing = useItemSharing();
	const [deleting, setDeleting] = useState<SmartListing | null>(null);
	const open = matchRoute({ to: "/smart/$id" });
	const openId = open ? Number(open.id) : null;
	const openComputed = matchRoute({ to: "/smart/computed/$key" });
	const saveAsEntry = useSaveAsEntry();
	const refresh = () => refreshSmart(queryClient);
	const sayFailed = useSayFailed();
	const rename = useMutation({
		mutationFn: ({ p, name }: { p: SmartListing; name: string }) =>
			saveSmartPlaylist({ ...p, name, naming: { kind: "byHand" } }),
		onError: sayFailed("Could not rename the smart playlist"),
		onSettled: refresh,
	});
	const remove = useActionState((id: number) => deleteSmartPlaylist(id), {
		removes: true,
		onFailed: sayFailed("Could not delete the smart playlist"),
		// Its open page leaves first, so what scrolls away is the playlist, not the page for a missing one.
		onDone: async (_, id) => {
			if (openId === id) {
				await leavePage(() => navigate({ to: "/" }));
			}
			await refresh();
		},
	});
	const play = async (rules: SmartRules) => {
		const { trackIds } = await queryClient.fetchQuery({
			queryKey: ["smart-preview", rules],
			queryFn: () => smartPlaylistPreview(rules),
		});
		const library = queryClient.getQueryData<readonly Track[]>(["tracks"]) ?? [];
		const byId = new Map(library.map((t) => [t.id, t]));
		player.play(
			trackIds.flatMap((id) => byId.get(id) ?? []),
			0,
		);
	};

	const playEntry = (rules: SmartRules): MenuEntry =>
		onRename && { label: "Play", icon: <Play />, onSelect: () => void play(rules) };
	const entries = (p: SmartListing): MenuEntry[] => [
		playEntry(p.rules),
		"separator",
		onRename && { label: "Rename", icon: <PencilLine />, onSelect: () => onRename(p) },
		{
			label: exportNameMenuLabel(p.exportName),
			icon: <FileOutput />,
			onSelect: () => {
				askPageEdit({ kind: "smart_playlist", id: p.id }, "export-name");
				void navigate({ to: "/smart/$id", params: { id: String(p.id) } });
			},
		},
		"separator",
		...sharing.entries(shareableSmart(p)),
		"separator",
		{
			label: "Delete…",
			icon: <Trash2 />,
			destructive: true,
			onSelect: () => setDeleting(p),
		},
	];

	/** What can be done to a playlist a "Group by" folder works out. */
	const computedEntries = (rules: SmartRules): MenuEntry[] => [
		playEntry(rules),
		saveAsEntry(rules),
	];

	return {
		list,
		/** The row of the open page. */
		openKey: openRowKey(openId, openComputed),
		entries,
		computedEntries,
		rename: (p: SmartListing, name: string) => rename.mutate({ p, name }),
		/** Share or Make private, for a folder the playlists are in. */
		folderScopeEntry: (folder: ShareableFolder) => sharing.scopeEntry(folder),
		unhide: sharing.unhide,
		error: rename.error ?? remove.error ?? sharing.error,
		dialogs: (
			<>
				{sharing.dialogs}
				{deleting && (
					<ConfirmDialog
						title={`Delete smart playlist “${deleting.name}”?`}
						confirmLabel="Delete smart playlist"
						destructive
						onCancel={() => setDeleting(null)}
						onConfirm={() => {
							const { id } = deleting;
							setDeleting(null);
							void remove.start(id);
						}}
					>
						<Facts>
							<Fact tone="kept">Songs stay in your library</Fact>
							<Fact tone="kept">On drives until next export</Fact>
						</Facts>
					</ConfirmDialog>
				)}
			</>
		),
	};
}
