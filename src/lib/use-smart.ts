import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useSayFailed } from "#/context/undo-context.ts";
import {
	type SmartRules,
	saveSmartPlaylist,
	smartPlaylistPreview,
	smartPlaylists,
} from "#/lib/api.ts";
import { NEW_ROW } from "#/lib/filter-rules.ts";
import { askPageEdit } from "#/lib/page-edit.ts";
import { autoName } from "#/lib/smart-rules.ts";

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
 * Makes a smart playlist with one empty tag rule, named for its rules until it has a name of its
 * own, and opens its page, where its rules are what is left to set.
 */
export function useCreateSmartPlaylist() {
	const queryClient = useQueryClient();
	const navigate = useNavigate();
	const sayFailed = useSayFailed();
	return useMutation({
		mutationFn: (name?: string) => {
			const rules: SmartRules = { match: "all", rows: [{ ...NEW_ROW }] };
			return saveSmartPlaylist({ id: 0, name: name ?? autoName(rules), rules });
		},
		onError: sayFailed("Could not make the smart playlist"),
		onSuccess: async (made) => {
			await queryClient.invalidateQueries({ queryKey: SMART_KEY });
			askPageEdit({ kind: "smart_playlist", id: made.id }, "rules");
			await navigate({ to: "/smart/$id", params: { id: String(made.id) } });
		},
	});
}

/** Makes a smart playlist of a search's rules, named for them, and opens its page. */
export function useSaveAsSmartPlaylist() {
	const queryClient = useQueryClient();
	const navigate = useNavigate();
	const sayFailed = useSayFailed();
	return useMutation({
		mutationFn: (rules: SmartRules) => saveSmartPlaylist({ id: 0, name: autoName(rules), rules }),
		onError: sayFailed("Could not save the smart playlist"),
		onSuccess: async (made) => {
			await queryClient.invalidateQueries({ queryKey: SMART_KEY });
			await navigate({ to: "/smart/$id", params: { id: String(made.id) } });
		},
	});
}
