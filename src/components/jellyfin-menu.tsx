import { useMutation, useQueryClient } from "@tanstack/react-query";
import { BrandGlyph } from "#/components/brand-icon.tsx";
import type { HeaderMenuEntry } from "#/components/header-menu.tsx";
import { useSayFailed, useUndo } from "#/context/undo-context.ts";
import { setJellyfinSelection, targetShortName } from "#/lib/api.ts";
import { type SelectionItem, selectionIncludes, toggleSelection } from "#/lib/export-selection.ts";
import { useJellyfinDestinations, useSyncTargets } from "#/lib/queries.ts";
import { usePhoneLayout } from "#/lib/use-phone-layout.ts";

/**
 * ⋯ rows that send a playlist, smart playlist or tag to each Jellyfin destination, ticked where
 * it goes now. They edit the same list as the destination's own chooser. A phone's sheet closes over
 * the tick, so there each row says how it stands and a note says what a press changed.
 */
export function useJellyfinMenu(item: SelectionItem | null): HeaderMenuEntry[] {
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
	if (item === null) {
		return [];
	}
	return (destinations.data ?? []).map((d) => {
		const target = targets.data?.find((t) => t.id === d.targetId);
		const name = target ? targetShortName(target) : d.serverName;
		const goes = selectionIncludes(d.selection, item);
		const state = `${goes ? "Goes" : "Does not go"} to Jellyfin: ${name}`;
		return {
			label: phone ? state : `Send to Jellyfin: ${name}`,
			icon: <BrandGlyph brand="jellyfin" />,
			checked: goes,
			disabled: save.isPending,
			hint: `Jellyfin on ${d.serverName}`,
			onSelect: () =>
				save.mutate(
					{ targetId: d.targetId, selection: toggleSelection(d.selection, item) },
					{
						onSuccess: () =>
							phone && note(`${goes ? "No longer goes" : "Now goes"} to Jellyfin: ${name}`),
					},
				),
		};
	});
}
