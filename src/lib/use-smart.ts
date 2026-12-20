import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useSayFailed } from "#/context/undo-context.ts";
import {
	type SmartRules,
	saveSmartPlaylist,
	smartPlaylistPreview,
	smartPlaylists,
} from "#/lib/api.ts";
import { askPageEdit } from "#/lib/page-edit.ts";
import { autoName, EMPTY_RULES } from "#/lib/smart-rules.ts";

/** The songs a rule set picks now; shared by the list's counts and the builder's preview. */
export function useSmartPreview(rules: SmartRules, enabled = true) {
	return useQuery({
		queryKey: ["smart-preview", rules],
		queryFn: () => smartPlaylistPreview(rules),
		placeholderData: keepPreviousData,
		enabled,
	});
}

export const SMART_KEY = ["smart-playlists"];

export function useSmartPlaylists() {
	return useQuery({ queryKey: SMART_KEY, queryFn: smartPlaylists });
}

/**
 * Makes an empty smart playlist, named for its rules until it has a name of its own, and opens its
 * page, where its rules are what is left to set.
 */
export function useCreateSmartPlaylist() {
	const queryClient = useQueryClient();
	const navigate = useNavigate();
	const sayFailed = useSayFailed();
	return useMutation({
		mutationFn: (name?: string) =>
			saveSmartPlaylist({ id: 0, name: name ?? autoName(EMPTY_RULES), rules: EMPTY_RULES }),
		onError: sayFailed("Could not make the smart playlist"),
		onSuccess: async (made) => {
			await queryClient.invalidateQueries({ queryKey: SMART_KEY });
			askPageEdit({ kind: "smart_playlist", id: made.id }, "rules");
			await navigate({ to: "/smart/$id", params: { id: String(made.id) } });
		},
	});
}
