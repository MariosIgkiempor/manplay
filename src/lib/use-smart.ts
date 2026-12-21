import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useSayFailed } from "#/context/undo-context.ts";
import {
	type Naming,
	nameTemplates,
	type SmartListing,
	type SmartRules,
	saveSmartPlaylist,
	smartPlaylistPreview,
	smartPlaylists,
} from "#/lib/api.ts";
import { NEW_ROW } from "#/lib/filter-rules.ts";
import { askPageEdit } from "#/lib/page-edit.ts";
import { GENERATED } from "#/lib/smart-name.ts";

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

export const NAME_TEMPLATES_KEY = ["name-templates"];

/** The library's name templates, their slots' tags by path. */
export function useNameTemplates() {
	return useQuery({ queryKey: NAME_TEMPLATES_KEY, queryFn: nameTemplates });
}

/** Changes how a smart playlist is named; its name follows at once. */
export function useSetNaming(playlist: SmartListing) {
	const queryClient = useQueryClient();
	const sayFailed = useSayFailed();
	return useMutation({
		mutationFn: (naming: Naming) => saveSmartPlaylist({ ...playlist, naming }),
		onError: sayFailed("Could not change how the smart playlist is named"),
		onSuccess: (stored) =>
			queryClient.setQueryData<SmartListing[]>(SMART_KEY, (old) =>
				(old ?? []).map((p) => (p.id === stored.id ? { ...p, ...stored } : p)),
			),
	});
}

/**
 * Makes a smart playlist with one empty tag rule, named after its rules unless it is given a name,
 * and opens its page, where its rules are what is left to set.
 */
export function useCreateSmartPlaylist() {
	const queryClient = useQueryClient();
	const navigate = useNavigate();
	const sayFailed = useSayFailed();
	return useMutation({
		mutationFn: (name?: string) => {
			const rules: SmartRules = { match: "all", rows: [{ ...NEW_ROW }] };
			return saveSmartPlaylist({
				id: 0,
				name: name ?? "",
				rules,
				naming: name === undefined ? GENERATED : { kind: "byHand" },
			});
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
		mutationFn: (rules: SmartRules) =>
			saveSmartPlaylist({ id: 0, name: "", rules, naming: GENERATED }),
		onError: sayFailed("Could not save the smart playlist"),
		onSuccess: async (made) => {
			await queryClient.invalidateQueries({ queryKey: SMART_KEY });
			await navigate({ to: "/smart/$id", params: { id: String(made.id) } });
		},
	});
}
