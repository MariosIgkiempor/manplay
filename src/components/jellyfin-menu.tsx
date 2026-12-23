import { useMutation, useQueryClient } from "@tanstack/react-query";
import { BrandGlyph } from "#/components/brand-icon.tsx";
import type { HeaderMenuItem } from "#/components/header-menu.tsx";
import { useSayFailed, useUndo } from "#/context/undo-context.ts";
import { setJellyfinSelection, targetShortName } from "#/lib/api.ts";
import { type SelectionItem, selectionIncludes, toggleSelection } from "#/lib/export-selection.ts";
import { useJellyfinDestinations, useSyncTargets } from "#/lib/queries.ts";
import { usePhoneLayout } from "#/lib/use-phone-layout.ts";

/**
 * Menu rows that send a playlist, smart playlist or tag to each Jellyfin destination, ticked where
 * it goes now. They edit the same list as the destination's own chooser. A phone's sheet closes over
 * the tick, so there each row says what a press does now and a note says what it did.
 */
export function useJellyfinRows(): (item: SelectionItem) => HeaderMenuItem[] {
	const queryClient = useQueryClient();
	const destinations = useJellyfinDestinations();
	const targets = useSyncTargets();
	const sayFailed = useSayFailed();
	const { note } = useUndo();
	const phone = usePhoneLayout();
	const save = useMutation({
		mutationFn: setJellyfinSelection,
		onError: sayFailed("Could not change what goes to Jellyfin"),
		onSettled: () => queryClient.invalidateQueries({ queryKey: ["jellyfin-destinations"] }),
	});
	return (item) =>
		(destinations.data ?? []).map((d) => {
			const target = targets.data?.find((t) => t.id === d.targetId);
			const name = target ? targetShortName(target) : d.serverName;
			const goes = selectionIncludes(d.selection, item);
			return {
				label: `${phone && goes ? "Stop sending" : "Send"} to Jellyfin: ${name}`,
				icon: <BrandGlyph brand="jellyfin" />,
				...(!phone && { checked: goes }),
				disabled: save.isPending,
				hint: `Jellyfin on ${d.serverName}`,
				onSelect: () =>
					save.mutate(
						{ targetId: d.targetId, selection: toggleSelection(d.selection, item) },
						{
							onSuccess: () =>
								phone && note(`${goes ? "Stopped sending" : "Will go"} to Jellyfin: ${name}`),
						},
					),
			};
		});
}

/** `useJellyfinRows` for the one item a page shows; none while it is not known. */
export function useJellyfinMenu(item: SelectionItem | null): HeaderMenuItem[] {
	const rows = useJellyfinRows();
	return item === null ? [] : rows(item);
}
