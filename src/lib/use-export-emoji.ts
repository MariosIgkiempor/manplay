import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useSayFailed } from "#/context/undo-context.ts";
import { exportEmoji, setExportEmoji } from "#/lib/api.ts";

const EXPORT_EMOJI_KEY = ["export-emoji"];

/**
 * Whether exported names put a tag's emoji in place of its words (the library's, inside a shared
 * library), and the switch for it.
 */
export function useExportEmoji() {
	const queryClient = useQueryClient();
	const sayFailed = useSayFailed();
	const on = useQuery({ queryKey: EXPORT_EMOJI_KEY, queryFn: exportEmoji });
	const set = useMutation({
		mutationFn: setExportEmoji,
		onError: sayFailed("Could not change emoji in exported names"),
		onSettled: () => queryClient.invalidateQueries({ queryKey: EXPORT_EMOJI_KEY }),
	});
	return { on: on.data, set: (next: boolean) => set.mutate(next) };
}
