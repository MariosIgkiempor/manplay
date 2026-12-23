import {
	keepPreviousData,
	type QueryClient,
	queryOptions,
	skipToken,
	useMutation,
	useQuery,
	useQueryClient,
} from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useSayFailed } from "#/context/undo-context.ts";
import {
	createSmartFolder,
	deleteSmartFolder,
	moveSmartItem,
	type Naming,
	nameTemplates,
	renameSmartFolder,
	type SmartFolderId,
	type SmartFolderKind,
	type SmartItem,
	type SmartListing,
	type SmartNode,
	type SmartPlace,
	type SmartPlaylist,
	type SmartRules,
	saveSmartPlaylist,
	setSmartFolderGroupBy,
	smartPlaylistPreview,
	smartPlaylists,
	smartTree,
	type TagOrder,
} from "#/lib/api.ts";
import { NEW_ROW } from "#/lib/filter-rules.ts";
import { askPageEdit } from "#/lib/page-edit.ts";
import { GENERATED } from "#/lib/smart-name.ts";
import { movedInTree, smartRowTree } from "#/lib/smart-rows.ts";
import { useTagOrder } from "#/lib/use-library-tags.ts";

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
 * Below the library's tags, which "Group by" folders are worked out from: whatever refreshes the
 * tags refreshes the tree.
 */
export const SMART_TREE_KEY = ["tags", "smart-tree"];

/** Reads the smart playlists again, and where they are. */
export function refreshSmart(queryClient: QueryClient): Promise<unknown> {
	return Promise.all(
		[SMART_KEY, SMART_TREE_KEY].map((queryKey) => queryClient.invalidateQueries({ queryKey })),
	);
}

/**
 * The tree with "Group by" folders in the sidebar's tag order. The one in the order before stays
 * until the next is read.
 */
const smartTreeIn = (tagOrder: TagOrder | null) =>
	queryOptions({
		queryKey: [...SMART_TREE_KEY, tagOrder],
		queryFn: tagOrder === null ? skipToken : () => smartTree(tagOrder),
		placeholderData: keepPreviousData,
	});

/** The smart playlists in their folders, as the backend has them. */
export function useSmartTree() {
	return useQuery(smartTreeIn(useTagOrder()));
}

/** `useSmartTree` as its rows are listed: the sidebar's, Perform's and a phone's. */
export function useSmartRowTree() {
	return useQuery({ ...smartTreeIn(useTagOrder()), select: smartRowTree });
}

/** Shows a smart playlist as it was just saved; its new rules or name may put it elsewhere. */
export function showSavedSmart(queryClient: QueryClient, stored: SmartPlaylist): Promise<void> {
	queryClient.setQueryData<SmartListing[]>(SMART_KEY, (old) =>
		(old ?? []).map((p) => (p.id === stored.id ? { ...p, ...stored } : p)),
	);
	return queryClient.invalidateQueries({ queryKey: SMART_TREE_KEY });
}

/** One edit of the folders: says so when it is refused, and shows the tree as it is after. */
function useSmartTreeEdit<Sent, Got>(edit: (sent: Sent) => Promise<Got>, failed: string) {
	const queryClient = useQueryClient();
	const sayFailed = useSayFailed();
	return useMutation({
		mutationFn: edit,
		onError: sayFailed(failed),
		onSettled: () => queryClient.invalidateQueries({ queryKey: SMART_TREE_KEY }),
	});
}

export interface NewSmartFolder {
	name: string;
	kind: SmartFolderKind;
	/** The hand-made folder it goes in; the top without one. */
	parent?: SmartFolderId;
}

export function useCreateSmartFolder() {
	return useSmartTreeEdit(
		({ name, kind, parent }: NewSmartFolder) => createSmartFolder(name, kind, parent ?? null),
		"Could not make the folder",
	);
}

export function useRenameSmartFolder() {
	return useSmartTreeEdit(
		({ id, name }: { id: SmartFolderId; name: string }) => renameSmartFolder(id, name),
		"Could not rename the folder",
	);
}

/** Sets the tags a "Group by" folder groups by. */
export function useSetSmartFolderGroupBy() {
	return useSmartTreeEdit(
		({ id, by }: { id: SmartFolderId; by: readonly string[] }) => setSmartFolderGroupBy(id, by),
		"Could not change what the folder groups by",
	);
}

/** Deletes a folder; what was put in it moves to where the folder was. */
export function useDeleteSmartFolder() {
	return useSmartTreeEdit(deleteSmartFolder, "Could not delete the folder");
}

export interface SmartMove {
	item: SmartItem;
	/** The hand-made folder it goes in; `null` for the top. */
	parent: SmartFolderId | null;
	place: SmartPlace;
}

/** Moves something in the tree, drawn in its new place at once. */
export function useMoveSmartItem() {
	const queryClient = useQueryClient();
	const { mutate, error } = useSmartTreeEdit(
		({ item, parent, place }: SmartMove) => moveSmartItem(item, parent, place),
		"Could not move it",
	);
	const move = (next: SmartMove) => {
		queryClient.setQueriesData<SmartNode[]>(
			{ queryKey: SMART_TREE_KEY },
			(old) => old && movedInTree(old, next),
		);
		mutate(next);
	};
	return { move, error };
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
		onSuccess: (stored) => showSavedSmart(queryClient, stored),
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
			await refreshSmart(queryClient);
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
			await refreshSmart(queryClient);
			await navigate({ to: "/smart/$id", params: { id: String(made.id) } });
		},
	});
}
