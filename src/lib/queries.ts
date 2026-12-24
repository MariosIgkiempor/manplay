import {
	type QueryClient,
	queryOptions,
	type UseQueryResult,
	useInfiniteQuery,
	useMutation,
	useQueries,
	useQuery,
	useQueryClient,
} from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useRef, useSyncExternalStore } from "react";
import { useSayFailed, useUndo } from "#/context/undo-context.ts";
import {
	type ActivitySource,
	activityHistory,
	analysisFailures,
	analysisSettings,
	analyzeTracks,
	auditFix,
	auditLibrary,
	auditPlace,
	backupAllowRemovals,
	backupAllowReplacing,
	backupNow,
	backupViews,
	type CoverReport,
	carryOver,
	chooseBackup,
	coverSearch,
	DEFAULT_PANEL_TABS,
	type Device,
	discogsTokenForget,
	discogsTokenSave,
	discogsTokenSaved,
	dismissCarry,
	dismissRestored,
	type EditHistoryQuery,
	type ExportName,
	editHistory,
	editHistoryDevices,
	emptyStreamCache,
	type FixReport,
	fsCopy,
	fsMakeDir,
	fsMove,
	fsRename,
	fsTrash,
	getDefaultScope,
	getDeviceName,
	getLibraryRoot,
	getLibraryView,
	getPanelTabs,
	getStreamedSongs,
	getTagClipboard,
	getUiSetting,
	type IgnoreRule,
	type ItemKind,
	type JoinChoice,
	jellyfinDestinations,
	jellyfinSettings,
	keepFileRemovals,
	keepSongs,
	type LeaveChoice,
	type LibraryRestore,
	libraryStatus,
	libsyncDecideDeletes,
	libsyncHome,
	libsyncJoin,
	libsyncJoinFolder,
	libsyncLeave,
	libsyncRename,
	libsyncSetAuto,
	libsyncStatus,
	libsyncSyncNow,
	listCarryCandidates,
	listClashes,
	listDifferingCues,
	listDuplicates,
	listFileRemovals,
	listLibraryChanges,
	listMissing,
	listRecentlyDeleted,
	listRemovedSongs,
	listSyncTargets,
	listTracks,
	migrateLibraryTags,
	newerLibrary,
	newSharedSongs,
	onAnalysisFinished,
	onLibrarySynced,
	type PanelTabs,
	type PlanId,
	pickAndScan,
	type ReleaseId,
	type Resolution,
	removeMissingNow,
	removeUnavailableStreamedSongs,
	rescanLibrary,
	resetLibrary,
	restoreContents,
	restoreDeleted,
	restoreView,
	retryRestore,
	type ServiceId,
	type StreamCacheUsage,
	type StreamedOnLeaving,
	type SyncTarget,
	saveAnalysisToFiles,
	serviceFlags,
	setAnalysisSettings,
	setDefaultScope,
	setDeviceName,
	setExportName,
	setLibraryView,
	setNewSharedSongs,
	setPanelTabs,
	setPlaylistKept,
	setServiceEnabled,
	setStreamCacheLimit,
	setTagClipboard,
	setUiSetting,
	startRestore,
	stopRestore,
	streamCacheUsage,
	streamOnly,
	syncApply,
	syncHistory,
	syncIgnore,
	syncRescan,
	syncRunFiles,
	syncScan,
	syncScans,
	syncUnignore,
	type TagPaths,
	type Track,
	type TrashGroup,
	tagsLookup,
	tagsLookupCover,
	tagsPreview,
	tagsRead,
	tagsSetCover,
	tagsWrite,
	tagsWriteMany,
	tagTracks,
	tagValueCreate,
	tagValues,
	tagValuesMigrate,
	takeOverBackup,
	thisDevice,
	trackCues,
	trashDuplicates,
	undoLibraryChanges,
	unsentChanges,
} from "#/lib/api.ts";
import { bumpArt } from "#/lib/art-version.ts";
import type { SongChange } from "#/lib/jobs.ts";
import { deletionsOf } from "#/lib/removals.ts";
import type { CoverWrite, LookupWrite } from "#/lib/tag-lookup.ts";
import { type TagReach, tagWithin, trackHasTag } from "#/lib/tag-tree.ts";
import { undoCoverChange, undoTagWrite } from "#/lib/undo-entries.ts";
import { TRACK_ANALYSIS_KEY } from "#/lib/use-track-analysis.ts";

/** Whether a newer dubpl8 set up the library, read once: it cannot change while the app runs. */
export const newerLibraryQuery = queryOptions({
	queryKey: ["newer-library"],
	queryFn: newerLibrary,
	staleTime: Number.POSITIVE_INFINITY,
	retry: false,
});

export function useNewerLibrary() {
	return useQuery(newerLibraryQuery);
}

/** What this device can do, for before it has been asked: everything a computer can. */
const COMPUTER: Device = {
	songs: "folder",
	drives: "listed",
	player: "page",
	converts: true,
	updatesItself: true,
};

/** Asks what this device can do, once; `DeviceGate` waits for the answer. */
export const deviceQuery = queryOptions({
	queryKey: ["device"],
	queryFn: thisDevice,
	staleTime: Number.POSITIVE_INFINITY,
	retry: false,
});

export function useDeviceQuery() {
	return useQuery(deviceQuery);
}

/** What this device can do: a phone streams its songs, and cannot convert or list drives. */
export function useDevice(): Device {
	return useDeviceQuery().data ?? COMPUTER;
}

/**
 * Every song in the library. It is read once and kept: each change the app makes (an edit, a
 * scan, a sync, an import) marks it stale, and only then is it read again. Reading it on every
 * page that shows songs meant moving and checking the whole library again each time. It is still
 * read again when the window comes back, for changes made to the files outside the app.
 */
export const tracksQuery = queryOptions({
	queryKey: ["tracks"],
	queryFn: listTracks,
	staleTime: Number.POSITIVE_INFINITY,
	refetchOnWindowFocus: "always",
});

export function useTracks() {
	return useQuery(tracksQuery);
}

/** A library tag's full path, `Genre/House`. */
type TagName = string;

/**
 * A tag renamed or merged just now, from the moment the move is saved until the library has been
 * read again: the songs as they were, so the page under the new name keeps showing them instead
 * of an empty tag while the new lists load.
 */
interface TagMoveHold {
	from: TagName;
	to: TagName;
	tracks: readonly Track[];
}

let tagMoveHold: TagMoveHold | null = null;
const tagMoveListeners = new Set<() => void>();

function setTagMoveHold(hold: TagMoveHold | null) {
	tagMoveHold = hold;
	for (const listener of tagMoveListeners) {
		listener();
	}
}

function watchTagMoveHold(listener: () => void) {
	tagMoveListeners.add(listener);
	return () => tagMoveListeners.delete(listener);
}

/** The songs `name` was known by before the move: the old name of it, or of the tag above it. */
function nameBeforeMove(hold: TagMoveHold, name: TagName): TagName | null {
	return tagWithin(name, hold.to) ? hold.from + name.slice(hold.to.length) : null;
}

/**
 * The songs carrying tag `name` or a tag below it. Just after a rename or merge into `name`, until
 * the library is read again, these are the songs the tag had under its old name (and those
 * already under the new one), so the page never shows the tag as empty on the way.
 */
export function useTagSongs(
	name: TagName,
	reach: TagReach = "withSubtags",
): Pick<UseQueryResult<Track[]>, "isPending" | "isError" | "error" | "refetch"> & {
	/** The songs, a read `Loaded` takes: the library's own state, except while a move holds them. */
	data: Track[];
	/** What the tag is still called in the lists not yet read again: its old name during a move. */
	listedAs: TagName;
} {
	const tracks = useTracks();
	const hold = useSyncExternalStore(watchTagMoveHold, () => tagMoveHold);
	const before = hold ? nameBeforeMove(hold, name) : null;
	const songs = useMemo(() => {
		if (hold && before !== null) {
			return hold.tracks.filter(
				(t) => trackHasTag(t, before, reach) || trackHasTag(t, name, reach),
			);
		}
		return (tracks.data ?? []).filter((t) => trackHasTag(t, name, reach));
	}, [tracks.data, hold, before, name, reach]);
	const held = before !== null;
	return {
		data: songs,
		isPending: tracks.isPending && !held,
		isError: tracks.isError && !held,
		error: tracks.error,
		refetch: tracks.refetch,
		listedAs: before ?? name,
	};
}

/** What a tag move does: `to` null deletes the tag; `follow` takes the open page along. */
export interface TagMoveRequest {
	from: TagName;
	to: TagName | null;
	/** Goes to where the page should be now (the new name, the tag above), before lists reload. */
	follow?: () => Promise<unknown>;
}

/**
 * Renames, merges or deletes a library tag and its subtags. The page moves first, holding the
 * songs it showed (`useTagSongs`), and only then are the lists read again, so neither the old
 * page nor the new one ever shows the tag with no songs.
 */
/**
 * Reads again what a library tag's rename, merge or delete changed. Smart playlists and name
 * templates come with their tags by path, so they too are read again for the new one.
 */
export async function refreshAfterTagMove(queryClient: ReturnType<typeof useQueryClient>) {
	await queryClient.invalidateQueries({ queryKey: ["tags"] });
	await queryClient.invalidateQueries({ queryKey: ["tracks"] });
	await queryClient.invalidateQueries({ queryKey: ["playlist-tracks"] });
	// Their rules name the tag, and one named after its tags is named anew.
	await queryClient.invalidateQueries({ queryKey: ["smart-playlists"] });
	await queryClient.invalidateQueries({ queryKey: ["name-templates"] });
}

export function useTagMove() {
	const queryClient = useQueryClient();
	const sayFailed = useSayFailed();
	return useMutation({
		mutationFn: async ({ from, to, follow }: TagMoveRequest) => {
			await migrateLibraryTags([from], to);
			const tracks = queryClient.getQueryData<Track[]>(["tracks"]) ?? [];
			if (to !== null) {
				setTagMoveHold({ from, to, tracks });
			}
			try {
				await follow?.();
				await refreshAfterTagMove(queryClient);
			} finally {
				if (tagMoveHold?.from === from && tagMoveHold.to === to) {
					setTagMoveHold(null);
				}
			}
		},
		onError: (error, { to }) =>
			sayFailed(to === null ? "Could not delete the tag" : "Could not rename the tag")(error),
	});
}

export const CUES_KEY_PREFIX = ["track-cues"] as const;
export const cuesKey = (trackId: number) => [...CUES_KEY_PREFIX, trackId] as const;

/** The songs with two sets of cues to pick from. */
export const DIFFERING_CUES_KEY = ["differing-cues"] as const;

export function useDifferingCues() {
	return useQuery({ queryKey: DIFFERING_CUES_KEY, queryFn: listDifferingCues });
}

/** Whether cues as read from the cache hold a hot cue (A–H), not only a memory cue. */
export const cuesHaveHotCue = (cues: unknown): boolean =>
	Array.isArray(cues) && cues.some((cue: { slot: number | null }) => cue.slot !== null);

/** A song's hot and memory cues; `trackId` null asks for nothing. */
export function useTrackCues(trackId: number | null) {
	return useQuery({
		queryKey: cuesKey(trackId ?? -1),
		queryFn: () => trackCues(trackId ?? -1),
		enabled: trackId !== null,
	});
}

/** The most runs a history list reads; a list this long may stop short of the oldest. */
export const HISTORY_LIMIT = 200;

/** Every list of the edit history; each is read again whenever it is shown. */
export const EDIT_HISTORY_KEY = ["edit-history"] as const;

/** Edits per page of the edit history. */
export const EDIT_HISTORY_PAGE = 200;

/** The edit history `filter` picks, a page at a time, newest first. */
export function useEditHistory(
	filter: Omit<EditHistoryQuery, "before" | "limit">,
	limit = EDIT_HISTORY_PAGE,
) {
	return useInfiniteQuery({
		queryKey: [...EDIT_HISTORY_KEY, filter, limit],
		queryFn: ({ pageParam }) =>
			editHistory({ ...filter, limit, ...(pageParam === null ? {} : { before: pageParam }) }),
		initialPageParam: null as number | null,
		getNextPageParam: (page) => (page.length < limit ? undefined : (page.at(-1)?.n ?? undefined)),
	});
}

/** The devices with edits in the edit history. */
export function useEditHistoryDevices() {
	return useQuery({ queryKey: [...EDIT_HISTORY_KEY, "devices"], queryFn: editHistoryDevices });
}

/** How many runs' files are read at the same time: a history lists many runs at once. */
const RUN_READS_AT_ONCE = 4;

/** The files each of `runs` touched, in their order, read a few runs at a time from the first on. */
export function useSyncRunsFiles(runs: readonly { id: number; finishedAt: number }[]) {
	const queryClient = useQueryClient();
	let waiting = 0;
	return useQueries({
		queries: runs.map(({ id, finishedAt }) => {
			// A run that goes on adds to its files, and ends later than it did.
			const queryKey = ["sync-run-files", id, finishedAt];
			const status = queryClient.getQueryState(queryKey)?.status ?? "pending";
			waiting += status === "pending" ? 1 : 0;
			return {
				queryKey,
				queryFn: () => syncRunFiles(id),
				enabled: status !== "pending" || waiting <= RUN_READS_AT_ONCE,
				staleTime: Number.POSITIVE_INFINITY,
			};
		}),
	});
}

export function useSyncHistory() {
	return useQuery({ queryKey: ["sync-history"], queryFn: () => syncHistory(HISTORY_LIMIT) });
}

/** Several sources' past runs at once, in the order of `sources`. */
export function useActivities(sources: readonly ActivitySource[]) {
	return useQueries({
		queries: sources.map((source) => ({
			queryKey: ["activity", source],
			queryFn: () => activityHistory(source, HISTORY_LIMIT),
		})),
	});
}

export function useActivity(source: ActivitySource) {
	return useQuery({
		queryKey: ["activity", source],
		queryFn: () => activityHistory(source, HISTORY_LIMIT),
	});
}

export function useSyncTargets() {
	return useQuery({ queryKey: ["sync-targets"], queryFn: listSyncTargets });
}

/** Refetched when a Backup's run starts or ends (`JobsProvider`). */
export const BACKUPS_KEY = ["backups"] as const;

/** How every Backup stands. */
export function useBackups() {
	return useQuery({ queryKey: BACKUPS_KEY, queryFn: backupViews });
}

/** How one Backup stands; `null` when the destination is not one. */
export function useBackup(targetId: number) {
	return useQuery({
		queryKey: BACKUPS_KEY,
		queryFn: backupViews,
		select: (all) => all.find((backup) => backup.targetId === targetId) ?? null,
	});
}

export function useBackupNow() {
	const queryClient = useQueryClient();
	return useMutation({
		mutationFn: backupNow,
		onSettled: () => queryClient.invalidateQueries({ queryKey: BACKUPS_KEY }),
	});
}

/** Lets the songs a run would not remove on its own leave the Backup. */
export function useAllowBackupRemovals() {
	const queryClient = useQueryClient();
	return useMutation({
		mutationFn: backupAllowRemovals,
		onSettled: () => queryClient.invalidateQueries({ queryKey: BACKUPS_KEY }),
	});
}

export function useAllowBackupReplacing() {
	const queryClient = useQueryClient();
	return useMutation({
		mutationFn: backupAllowReplacing,
		onSettled: () => queryClient.invalidateQueries({ queryKey: BACKUPS_KEY }),
	});
}

/** Makes a destination the user has not said the use of yet a Backup. */
export function useChooseBackup() {
	const queryClient = useQueryClient();
	return useMutation({
		mutationFn: chooseBackup,
		onSettled: async () => {
			await queryClient.invalidateQueries({ queryKey: BACKUPS_KEY });
			await queryClient.invalidateQueries({ queryKey: ["sync-targets"] });
		},
	});
}

/** Kept up to date by the `restore-status` events (`JobsProvider`). */
export const RESTORE_KEY = ["restore"] as const;

/** How far restoring a library is, and what it left to do. */
export function useRestore() {
	return useQuery({ queryKey: RESTORE_KEY, queryFn: restoreView });
}

const restoreContentsKey = (targetId: number) => ["restore-contents", targetId] as const;

/** What a destination has to restore, read from it when shown. */
export function useRestoreContents(targetId: number) {
	return useQuery({
		queryKey: restoreContentsKey(targetId),
		queryFn: () => restoreContents(targetId),
		refetchOnWindowFocus: false,
		// A wrong key or a folder that is gone does not change by asking again.
		retry: false,
	});
}

export function useStartLibraryRestore() {
	const queryClient = useQueryClient();
	return useMutation({
		mutationFn: (what: LibraryRestore) => startRestore({ kind: "library", ...what }),
		onSettled: () => queryClient.invalidateQueries({ queryKey: RESTORE_KEY }),
	});
}

function useRestoreAction(run: () => Promise<void>) {
	const queryClient = useQueryClient();
	return useMutation({
		mutationFn: run,
		onSettled: () => queryClient.invalidateQueries({ queryKey: RESTORE_KEY }),
	});
}

export const useRetryRestore = () => useRestoreAction(retryRestore);
export const useStopRestore = () => useRestoreAction(stopRestore);
export const useDismissRestored = () => useRestoreAction(dismissRestored);

/** Makes the Backup this library was restored from this device's own. */
export function useTakeOverBackup() {
	const queryClient = useQueryClient();
	return useMutation({
		mutationFn: takeOverBackup,
		onSettled: () => queryClient.invalidateQueries({ queryKey: BACKUPS_KEY }),
	});
}

/** Every destination with a Jellyfin server, with the playlists it sends. */
export function useJellyfinDestinations() {
	return useQuery({ queryKey: ["jellyfin-destinations"], queryFn: jellyfinDestinations });
}

/** The Jellyfin server saved for a destination, or null. */
export function useJellyfinSettings(targetId: number) {
	return useQuery({
		queryKey: ["jellyfin", targetId],
		queryFn: () => jellyfinSettings(targetId),
	});
}

export const LIBRARY_HOME_KEY = ["library-home"] as const;
const ANALYSIS_SETTINGS_KEY = ["analysis-settings"] as const;
const DEFAULT_SCOPE_KEY = ["default-scope"] as const;

/**
 * Reads the library's settings again: another member may have changed them (a sync brought it
 * in), or an undo put one back. The library's name comes with its home.
 */
function refetchLibrarySettings(queryClient: ReturnType<typeof useQueryClient>): void {
	for (const queryKey of [
		ANALYSIS_SETTINGS_KEY,
		DEFAULT_SCOPE_KEY,
		LIBRARY_HOME_KEY,
		SYNC_SCANS_KEY,
	]) {
		void queryClient.invalidateQueries({ queryKey });
	}
}

/** Renames the shared library for everyone in it. */
export function useRenameLibrary() {
	const queryClient = useQueryClient();
	return useMutation({
		mutationFn: libsyncRename,
		onSettled: () => queryClient.invalidateQueries({ queryKey: LIBRARY_HOME_KEY }),
	});
}

/** Where this device's shared library is kept, if it is in one. */
export function useLibraryHome() {
	return useQuery({ queryKey: LIBRARY_HOME_KEY, queryFn: libsyncHome });
}

export const STREAMED_SONGS_KEY = ["streamed-songs"] as const;

/** The songs listed here without a file, and whether they can still play. */
export function useStreamedSongs() {
	return useQuery({ queryKey: STREAMED_SONGS_KEY, queryFn: getStreamedSongs });
}

/** Removes the songs of a shared library this device left, after a copy of the database is saved. */
export function useRemoveUnavailableStreamedSongs() {
	const queryClient = useQueryClient();
	const refresh = useRefreshItems();
	return useMutation({
		mutationFn: removeUnavailableStreamedSongs,
		onSettled: async () => {
			await queryClient.invalidateQueries({ queryKey: STREAMED_SONGS_KEY });
			await refresh();
		},
	});
}

/** Whether this device is in a shared library: until then nothing is sent to anyone. */
export function useSharingOn() {
	const home = useLibraryHome().data;
	return home !== undefined && home.kind !== "none";
}

export const CLASHES_KEY = ["clashes"] as const;

/** Two items with one name, waiting for the user (tags, playlists, smart playlists). */
export function useClashes() {
	return useQuery({ queryKey: CLASHES_KEY, queryFn: listClashes });
}

export const DELETED_KEY = ["recently-deleted"] as const;

/** Shared items deleted in the last 90 days, who deleted them and when. */
export function useRecentlyDeleted() {
	return useQuery({ queryKey: DELETED_KEY, queryFn: listRecentlyDeleted });
}

/** Everything a share, a make-private, a hide or a clash choice can change in the lists. */
/** Sets or clears the name a tag, playlist or smart playlist is exported as. */
export function useSetExportName(kind: ItemKind, id: number | null) {
	const refresh = useRefreshItems();
	const sayFailed = useSayFailed();
	return useMutation({
		mutationFn: (name: ExportName | null) =>
			id === null ? Promise.resolve() : setExportName(kind, id, name),
		onError: sayFailed("Could not change its name on drives"),
		onSuccess: refresh,
	});
}

export function useRefreshItems() {
	const queryClient = useQueryClient();
	return async () => {
		await Promise.all(
			[
				CLASHES_KEY,
				DELETED_KEY,
				["tags"],
				["playlists"],
				["smart-playlists"],
				["tracks"],
				["playlist-tracks"],
				CUES_KEY_PREFIX,
				DIFFERING_CUES_KEY,
				TRACK_ANALYSIS_KEY,
			].map((queryKey) => queryClient.invalidateQueries({ queryKey })),
		);
	};
}

/** Takes a deleted item back; the lists and the deleted list refresh. */
export function useRestoreDeleted() {
	const refresh = useRefreshItems();
	return useMutation({
		mutationFn: ({ kind, uid }: { kind: ItemKind; uid: string }) => restoreDeleted(kind, uid),
		onSettled: refresh,
	});
}

/** Where a shared library can be kept: on a destination, or in the library folder itself. */
export type LibraryPlace = { kind: "target"; target: SyncTarget } | { kind: "folder" };

/**
 * Joins or starts a shared library on a destination or in the library folder, and says what the
 * first sync could not do (null when it all went through). Everything shared changes in the lists.
 */
export function useJoinLibrary() {
	const queryClient = useQueryClient();
	const refresh = useRefreshItems();
	return useMutation({
		mutationFn: async ({
			place,
			choice,
		}: {
			place: LibraryPlace;
			choice: JoinChoice;
		}): Promise<string | null> =>
			place.kind === "target"
				? (await libsyncJoin(place.target.id, choice)).error
				: (await libsyncJoinFolder(choice)).error,
		onSettled: async () => {
			// Not read again now: the dialog that asked is still open on what it found before.
			await queryClient.invalidateQueries({ queryKey: LIBRARY_INSPECT_KEY, refetchType: "none" });
			await queryClient.invalidateQueries({ queryKey: ["sync-targets"] });
			await queryClient.invalidateQueries({ queryKey: LIBRARY_HOME_KEY });
			await refresh();
		},
	});
}

/** What a folder holds, as the dialogs that join or start a library and the members list read it. */
export const LIBRARY_INSPECT_KEY = ["library-inspect"] as const;
export const LIBRARY_SYNC_KEY = ["library-sync-status"] as const;
export const LIBRARY_CHANGES_KEY = ["library-changes"] as const;
export const FILE_REMOVALS_KEY = ["file-removals"] as const;

/** The shared library's syncing: on its own or not, how the last one went, what it holds back. */
export function useLibrarySyncStatus() {
	return useQuery({
		queryKey: LIBRARY_SYNC_KEY,
		queryFn: libsyncStatus,
		enabled: useSharingOn(),
	});
}

/**
 * Follows the shared library's syncs, which the backend runs on its own: the sync status and the
 * list of changes refresh after each one, and the lists when something arrived. Mount it once.
 */
export function useLibrarySyncWatch() {
	const queryClient = useQueryClient();
	const refresh = useRefreshItems();
	// `refresh` is a new function every render; the subscription must not follow it.
	const refreshRef = useRef(refresh);
	refreshRef.current = refresh;
	useEffect(() => {
		const stop = onLibrarySynced((last) => {
			void queryClient.invalidateQueries({ queryKey: LIBRARY_SYNC_KEY });
			void queryClient.invalidateQueries({ queryKey: UNSENT_KEY });
			void queryClient.invalidateQueries({ queryKey: EDIT_HISTORY_KEY });
			void queryClient.invalidateQueries({ queryKey: DIFFERING_CUES_KEY });
			// What a removal waits for can change with nothing received: a Trash that refused.
			void queryClient.invalidateQueries({ queryKey: FILE_REMOVALS_KEY });
			void queryClient.invalidateQueries({ queryKey: REMOVED_SONGS_KEY });
			if (last.received > 0 || last.songsGone > 0) {
				refetchLibrarySettings(queryClient);
				bumpArt();
				void queryClient.invalidateQueries({ queryKey: LIBRARY_CHANGES_KEY });
				void refreshRef.current();
			}
		});
		return () => {
			void stop.then((unlisten) => unlisten());
		};
	}, [queryClient]);
}

const UNSENT_KEY = ["unsent-changes"] as const;
const UNSENT_EVERY_MS = 3000;

/** How many edits made here wait to be sent. Counted every few seconds, as any action adds some. */
export function useUnsentChanges() {
	return useQuery({
		queryKey: UNSENT_KEY,
		queryFn: unsentChanges,
		enabled: useSharingOn(),
		refetchInterval: UNSENT_EVERY_MS,
	});
}

/** Switches the shared library's own syncing on or off. */
export function useSetLibraryAuto() {
	const queryClient = useQueryClient();
	return useMutation({
		mutationFn: libsyncSetAuto,
		onSettled: () => queryClient.invalidateQueries({ queryKey: LIBRARY_SYNC_KEY }),
	});
}

/** Asks for a sync of the shared library now; `useLibrarySyncWatch` shows what it did. */
export function useSyncLibraryNow() {
	return useMutation({ mutationFn: libsyncSyncNow });
}

/** Settles held deletions: let them through, or keep the items. */
export function useDecideDeletes() {
	const queryClient = useQueryClient();
	return useMutation({
		mutationFn: libsyncDecideDeletes,
		onSettled: () => queryClient.invalidateQueries({ queryKey: LIBRARY_SYNC_KEY }),
	});
}

/** What other devices' edits changed here in the last 30 days, one entry per sync. */
export function useLibraryChanges() {
	return useQuery({
		queryKey: LIBRARY_CHANGES_KEY,
		queryFn: listLibraryChanges,
		enabled: useSharingOn(),
	});
}

/** The songs another device removed from the shared library that are still here. */
export function useFileRemovals() {
	return useQuery({
		queryKey: FILE_REMOVALS_KEY,
		queryFn: listFileRemovals,
		enabled: useSharingOn(),
	});
}

/** Keeps songs whose removal waits: every device has them again. */
export function useKeepFileRemovals() {
	return useMutation({ mutationFn: keepFileRemovals, onSettled: useRefreshFileRemovals() });
}

const REMOVED_SONGS_KEY = ["removed-songs"] as const;

/** The songs removed for everyone in the last 90 days, newest first. */
export function useRemovedSongs() {
	return useQuery({
		queryKey: REMOVED_SONGS_KEY,
		queryFn: listRemovedSongs,
	});
}

/** How many entries Recently deleted lists. */
export function useRecentlyDeletedCount(): number {
	const items = useRecentlyDeleted().data?.length ?? 0;
	const removed = useRemovedSongs().data;
	return items + (removed ? deletionsOf(removed).length : 0);
}

/** Reads again the removed songs and the library, once some were kept or removed. */
export function useRefreshFileRemovals() {
	const queryClient = useQueryClient();
	const refresh = useRefreshItems();
	return async () => {
		await Promise.all([
			queryClient.invalidateQueries({ queryKey: FILE_REMOVALS_KEY }),
			queryClient.invalidateQueries({ queryKey: REMOVED_SONGS_KEY }),
			refresh(),
		]);
	};
}

/** Takes one sync's changes back for everyone; the lists and the list of changes refresh. */
export function useUndoLibraryChanges() {
	const queryClient = useQueryClient();
	const refresh = useRefreshItems();
	return useMutation({
		mutationFn: undoLibraryChanges,
		onSettled: async () => {
			refetchLibrarySettings(queryClient);
			await queryClient.invalidateQueries({ queryKey: LIBRARY_CHANGES_KEY });
			await refresh();
		},
	});
}

/** Leaves the shared library; the lists drop or keep the shared items. */
export function useLeaveLibrary() {
	const queryClient = useQueryClient();
	const refresh = useRefreshItems();
	return useMutation({
		mutationFn: ({
			choice,
			sync,
			streamed,
		}: {
			choice: LeaveChoice;
			sync: boolean;
			streamed?: StreamedOnLeaving | undefined;
		}) => libsyncLeave(choice, sync, streamed),
		onSettled: async () => {
			await queryClient.invalidateQueries({ queryKey: STREAMED_SONGS_KEY });
			await queryClient.invalidateQueries({ queryKey: ["sync-targets"] });
			await queryClient.invalidateQueries({ queryKey: LIBRARY_HOME_KEY });
			await refresh();
		},
	});
}

/** This device's name as other members of a shared library see it. */
export function useDeviceName() {
	const queryClient = useQueryClient();
	const name = useQuery({ queryKey: ["device-name"], queryFn: getDeviceName });
	const save = useMutation({
		mutationFn: setDeviceName,
		onSuccess: (next) => queryClient.setQueryData(["device-name"], next),
	});
	return { name, save };
}

/** What becomes of songs other devices add to the shared library, and the means to change it. */
export function useNewSharedSongs() {
	const queryClient = useQueryClient();
	const choice = useQuery({ queryKey: ["new-shared-songs"], queryFn: newSharedSongs });
	const save = useMutation({
		mutationFn: setNewSharedSongs,
		onSuccess: (_, next) => queryClient.setQueryData(["new-shared-songs"], next),
	});
	return { choice, save };
}

const STREAM_CACHE_KEY = ["stream-cache"] as const;

/** How full the stream cache is, and the means to resize or empty it. */
export function useStreamCache() {
	const queryClient = useQueryClient();
	const usage = useQuery({ queryKey: STREAM_CACHE_KEY, queryFn: streamCacheUsage });
	const store = (next: StreamCacheUsage) => queryClient.setQueryData(STREAM_CACHE_KEY, next);
	const resize = useMutation({ mutationFn: setStreamCacheLimit, onSuccess: store });
	const empty = useMutation({ mutationFn: emptyStreamCache, onSuccess: store });
	return { usage, resize, empty };
}

/** Keeps streamed songs on this device; the list shows them kept once their files are in. */
export function useKeepSongs() {
	const queryClient = useQueryClient();
	const sayFailed = useSayFailed();
	return useMutation({
		mutationFn: keepSongs,
		onError: sayFailed("Could not keep them on this device"),
		onSuccess: () => queryClient.invalidateQueries({ queryKey: ["tracks"] }),
	});
}

/** Streams kept songs instead: their files go to the trash. */
export function useStreamOnly() {
	const queryClient = useQueryClient();
	const sayFailed = useSayFailed();
	return useMutation({
		mutationFn: streamOnly,
		onError: sayFailed("Could not take them off this device"),
		onSuccess: () => queryClient.invalidateQueries({ queryKey: ["tracks"] }),
	});
}

/** Keeps a playlist's songs on this device, or stops. */
export function useSetPlaylistKept() {
	const queryClient = useQueryClient();
	const sayFailed = useSayFailed();
	return useMutation({
		mutationFn: ({ id, kept }: { id: number; kept: boolean }) => setPlaylistKept(id, kept),
		onError: sayFailed("Could not change what is kept here"),
		onSuccess: () => queryClient.invalidateQueries({ queryKey: ["playlists"] }),
	});
}

/** The scope new tags and playlists get, and the means to change it. */
export function useDefaultScope() {
	const queryClient = useQueryClient();
	const scope = useQuery({ queryKey: DEFAULT_SCOPE_KEY, queryFn: getDefaultScope });
	const save = useMutation({
		mutationFn: setDefaultScope,
		onSuccess: (_, next) => queryClient.setQueryData(DEFAULT_SCOPE_KEY, next),
	});
	return { scope, save };
}

export const SYNC_KEY = ["sync-run"] as const;

/** Every query fed by the background reads of the destinations; refetched on `sync-scan` events. */
export const SYNC_SCANS_KEY = ["sync-scans"] as const;

/** What the background reads found per destination, and which are waiting or being read. */
export function useSyncScans() {
	return useQuery({ queryKey: [...SYNC_SCANS_KEY, "status"], queryFn: syncScans });
}

const targetScanQuery = (targetId: number) => ({
	queryKey: [...SYNC_SCANS_KEY, "target", targetId],
	queryFn: () => syncScan(targetId),
});

/** The latest read of one destination in full; null before its first read. */
export function useTargetScan(targetId: number) {
	return useQuery(targetScanQuery(targetId));
}

/** The latest reads of several destinations, in the order given. */
export function useTargetScans(targetIds: readonly number[]) {
	return useQueries({ queries: targetIds.map(targetScanQuery) });
}

/** Ignores or unignores destination-only files of one destination, then shows its read again. */
export function useSyncIgnore() {
	const queryClient = useQueryClient();
	return useMutation({
		mutationFn: ({
			targetId,
			rules,
			ignored,
		}: {
			targetId: number;
			rules: IgnoreRule[];
			ignored: boolean;
		}) => (ignored ? syncIgnore(targetId, rules) : syncUnignore(targetId, rules)),
		onSettled: () => queryClient.invalidateQueries({ queryKey: SYNC_SCANS_KEY }),
	});
}

/** Reads destinations again ahead of anything else waiting, e.g. on Refresh. */
export function useSyncRescan() {
	return useMutation({ mutationFn: (ids: number[]) => syncRescan(ids) });
}

/** Runs the actions of a reviewed plan that the user confirmed. */
export function useSyncApply() {
	const queryClient = useQueryClient();
	return useMutation({
		mutationKey: SYNC_KEY,
		mutationFn: ({
			planIds,
			actionIds,
			resolutions,
		}: {
			planIds: PlanId[];
			actionIds: number[];
			resolutions?: Record<number, Resolution>;
		}) => syncApply(planIds, actionIds, resolutions),
		onSettled: async () => {
			await queryClient.invalidateQueries({ queryKey: ["sync-history"] });
			await queryClient.invalidateQueries({ queryKey: ["sync-targets"] });
			await queryClient.invalidateQueries({ queryKey: ["tracks"] });
		},
	});
}

export function useLibraryRoot() {
	return useQuery({ queryKey: ["library-root"], queryFn: getLibraryRoot });
}

export function useLibraryStatus() {
	return useQuery({ queryKey: ["library-status"], queryFn: libraryStatus });
}

/** Tracks whose files are gone; only fetched while `enabled` (the list drawer is open). */
export function useMissingTracks(enabled: boolean) {
	return useQuery({ queryKey: ["missing-tracks"], queryFn: listMissing, enabled });
}

/** Songs stored more than once (same audio); re-run after any file change. */
export function useDuplicates() {
	return useQuery({
		queryKey: ["duplicates"],
		queryFn: listDuplicates,
		staleTime: Number.POSITIVE_INFINITY,
	});
}

/** Re-encoded songs whose old audio has tags or playlists to carry over. */
export function useCarryCandidates() {
	return useQuery({
		queryKey: ["carry"],
		queryFn: listCarryCandidates,
		staleTime: Number.POSITIVE_INFINITY,
	});
}

/** Carries tags and playlists over to the new audio, or leaves them (`trackId` null). */
export function useCarryDecision() {
	const queryClient = useQueryClient();
	return useMutation({
		mutationFn: async ({ oldFp, trackId }: { oldFp: string; trackId: number | null }) => {
			if (trackId === null) {
				await dismissCarry(oldFp);
			} else {
				await carryOver(oldFp, trackId);
			}
		},
		onSettled: async () => {
			await queryClient.invalidateQueries({ queryKey: CUES_KEY_PREFIX });
			await queryClient.invalidateQueries({ queryKey: TRACK_ANALYSIS_KEY });
			await refreshAfterFsChange(queryClient);
		},
	});
}

/** Ends the grace period for missing tracks. Their remote copies are offered for deletion at the next sync review. */
export function useRemoveMissing() {
	const queryClient = useQueryClient();
	return useMutation({
		mutationFn: removeMissingNow,
		onSuccess: async () => {
			await queryClient.invalidateQueries({ queryKey: ["library-status"] });
			await queryClient.invalidateQueries({ queryKey: ["missing-tracks"] });
			await queryClient.invalidateQueries({ queryKey: ["tracks"] });
		},
	});
}

/** Rebuilds the library database from disk. Does not trigger a sync. */
export function useResetLibrary() {
	const queryClient = useQueryClient();
	return useMutation({
		mutationKey: SCAN_KEY,
		mutationFn: resetLibrary,
		onSettled: async () => {
			for (const key of ["tracks", "library-root", "library-status", "playlists", "tags"]) {
				await queryClient.invalidateQueries({ queryKey: [key] });
			}
		},
	});
}

export const ANALYSIS_KEY = ["analysis"] as const;

/**
 * Detects BPM and key. `trackIds` omitted analyzes every track not analyzed yet; with ids,
 * those tracks are analyzed again.
 */
export function useAnalyze() {
	const queryClient = useQueryClient();
	const sayFailed = useSayFailed();
	return useMutation({
		mutationKey: ANALYSIS_KEY,
		mutationFn: (trackIds?: number[]) => analyzeTracks(trackIds, trackIds !== undefined),
		onError: sayFailed("Could not analyze"),
		onSettled: () => refreshAfterAnalysis(queryClient),
	});
}

/** Analyzes songs afresh, discarding the BPM, key and grid set on them by hand. */
export function useRedetect() {
	const queryClient = useQueryClient();
	const sayFailed = useSayFailed();
	return useMutation({
		mutationKey: ANALYSIS_KEY,
		mutationFn: (trackIds: number[]) => analyzeTracks(trackIds, true, true),
		onError: sayFailed("Could not analyze"),
		onSettled: () => refreshAfterAnalysis(queryClient),
	});
}

/** Shows the results of every analysis run as it ends, background runs included. Mounted once. */
export function useAnalysisResults() {
	const queryClient = useQueryClient();
	useEffect(() => {
		let cancelled = false;
		let unlisten: (() => void) | undefined;
		void onAnalysisFinished(() => void refreshAfterAnalysis(queryClient)).then((fn) => {
			if (cancelled) {
				fn();
			} else {
				unlisten = fn;
			}
		});
		return () => {
			cancelled = true;
			unlisten?.();
		};
	}, [queryClient]);
}

async function refreshAfterAnalysis(queryClient: ReturnType<typeof useQueryClient>) {
	for (const key of [
		"tracks",
		"playlist-tracks",
		"analysis-failures",
		"tag-values",
		"track-analysis",
	]) {
		await queryClient.invalidateQueries({ queryKey: [key] });
	}
}

/** Writes every saved BPM and key result into the files' tags. */
export function useSaveAnalysisToFiles() {
	const queryClient = useQueryClient();
	return useMutation({
		mutationKey: ANALYSIS_KEY,
		mutationFn: saveAnalysisToFiles,
		onSettled: () => refreshAfterAnalysis(queryClient),
	});
}

export function useAnalysisSettings() {
	return useQuery({ queryKey: ANALYSIS_SETTINGS_KEY, queryFn: analysisSettings });
}

export function useSetAnalysisSettings() {
	const queryClient = useQueryClient();
	return useMutation({
		mutationFn: setAnalysisSettings,
		onMutate: (next) => queryClient.setQueryData(ANALYSIS_SETTINGS_KEY, next),
		onSettled: () => queryClient.invalidateQueries({ queryKey: ANALYSIS_SETTINGS_KEY }),
	});
}

/** Songs whose analysis failed; only fetched while `enabled`. */
export function useAnalysisFailures(enabled: boolean) {
	return useQuery({ queryKey: ["analysis-failures"], queryFn: analysisFailures, enabled });
}

export const SCAN_KEY = ["scan"] as const;

export type ScanMode = "saved" | "changed" | "pick";

/** What a read of the music folder found: the songs it holds, and which came and went since the last list. */
export interface ScanResult {
	songs: number;
	/** Null for a new folder, or when no list was read before to compare with. */
	change: SongChange | null;
	/** Whether the list of songs has to be read again to show what was found. */
	songsStale: boolean;
}

/** Songs in `after` but not `before`, and the other way round. */
function songChange(before: readonly Track[], after: readonly Track[]): SongChange {
	const was = new Set(before.map((t) => t.id));
	const now = new Set(after.map((t) => t.id));
	return {
		added: after.filter((t) => !was.has(t.id)).length,
		gone: before.filter((t) => !now.has(t.id)).length,
	};
}

/** Reads the music folder, then the page's list of songs again when that is out of date. */
export async function readMusicFolder(
	queryClient: QueryClient,
	mode: ScanMode,
): Promise<ScanResult | null> {
	if (mode === "pick") {
		const picked = await pickAndScan();
		return picked === null ? null : { songs: picked, change: null, songsStale: true };
	}
	const before = queryClient.getQueryData<Track[]>(["tracks"]);
	const read = await rescanLibrary(mode === "saved");
	if (read === null) {
		return null;
	}
	const { songs, songsChanged } = read;
	if (before === undefined) {
		// A list that failed to load is read again whatever the scan found.
		const unread = queryClient.getQueryState(["tracks"])?.status === "error";
		return { songs, change: null, songsStale: songsChanged || unread };
	}
	const after = songsChanged
		? await queryClient.fetchQuery({ queryKey: ["tracks"], queryFn: listTracks, staleTime: 0 })
		: before;
	return { songs, change: songChange(before, after), songsStale: false };
}

/** Reads again what a scan can have changed. */
export async function refreshAfterScan(queryClient: QueryClient, result: ScanResult | null) {
	await Promise.all(
		[
			...(result === null || result.songsStale ? [["tracks"]] : []),
			["library-root"],
			// A new folder leaves the shared library the old one held.
			LIBRARY_HOME_KEY,
			["library-status"],
			["playlists"],
			["tags"],
		].map((queryKey) => queryClient.invalidateQueries({ queryKey })),
	);
}

/**
 * Scans the library: `"saved"` reads every file of the remembered folder again, `"changed"` only
 * its new and changed files (what a launch does), `"pick"` asks for a new folder. Resolves to
 * what it found, or null when no folder was chosen.
 * Nothing is sent to a sync destination until it is reviewed and confirmed in Export.
 */
export function useScan() {
	const queryClient = useQueryClient();
	return useMutation({
		mutationKey: SCAN_KEY,
		mutationFn: (mode: ScanMode) => readMusicFolder(queryClient, mode),
		onSuccess: (result) => refreshAfterScan(queryClient, result),
	});
}

/** Everything that can change when files move on disk (the backend rescans afterwards). */
export async function refreshAfterFsChange(queryClient: ReturnType<typeof useQueryClient>) {
	await Promise.all(
		[
			"fs",
			"tracks",
			"playlists",
			"tags",
			"library-status",
			"audit",
			"tag-values",
			"duplicates",
			"carry",
			...FILE_REMOVALS_KEY,
			...REMOVED_SONGS_KEY,
		].map((k) => queryClient.invalidateQueries({ queryKey: [k] })),
	);
}

export function useFsMakeDir() {
	const queryClient = useQueryClient();
	return useMutation({
		mutationFn: ({ parent, name }: { parent: string; name: string }) => fsMakeDir(parent, name),
		onSettled: () => queryClient.invalidateQueries({ queryKey: ["fs"] }),
	});
}

export function useFsRename() {
	const queryClient = useQueryClient();
	return useMutation({
		mutationFn: ({ path, newName }: { path: string; newName: string }) => fsRename(path, newName),
		onSettled: () => refreshAfterFsChange(queryClient),
	});
}

export function useFsCopy() {
	const queryClient = useQueryClient();
	return useMutation({
		mutationFn: ({ paths, dest }: { paths: string[]; dest: string }) => fsCopy(paths, dest),
		onSettled: () => refreshAfterFsChange(queryClient),
	});
}

export function useFsTrash() {
	const queryClient = useQueryClient();
	return useMutation({
		mutationFn: (paths: string[]) => fsTrash(paths),
		onSettled: () => refreshAfterFsChange(queryClient),
	});
}

export function useTrashDuplicates() {
	const queryClient = useQueryClient();
	return useMutation({
		mutationFn: (groups: TrashGroup[]) => trashDuplicates(groups),
		onSettled: () => refreshAfterFsChange(queryClient),
	});
}

export function useFsMove() {
	const queryClient = useQueryClient();
	return useMutation({
		mutationFn: ({ paths, dest }: { paths: string[]; dest: string }) => fsMove(paths, dest),
		onSettled: () => refreshAfterFsChange(queryClient),
	});
}

/** Library health findings; re-run automatically after any file change. */
export function useAudit() {
	return useQuery({
		queryKey: ["audit"],
		queryFn: auditLibrary,
		staleTime: Number.POSITIVE_INFINITY,
	});
}

export function useAuditFix() {
	const queryClient = useQueryClient();
	return useMutation({
		mutationFn: (paths: string[]) => auditFix(paths),
		onSettled: () => refreshAfterFsChange(queryClient),
	});
}

/** Tags shared by the songs at or under `path`. */
export function useTagsRead(path: TagPaths) {
	return useQuery({
		queryKey: ["file-tags", path],
		queryFn: () => tagsRead(path),
		gcTime: 0,
	});
}

/** Known values of a tag field (artists, genres, ...), refreshed by every scan. */
export function useTagValues(field: string, enabled: boolean) {
	return useQuery({
		queryKey: ["tag-values", field],
		queryFn: () => tagValues(field),
		enabled,
		staleTime: 30_000,
	});
}

/** Library tab last used, stored in the database. `view` is null until it has loaded. */
export function useLibraryView() {
	const queryClient = useQueryClient();
	const query = useQuery({ queryKey: ["library-view"], queryFn: getLibraryView });
	const set = useMutation({
		mutationFn: setLibraryView,
		onMutate: (view) => queryClient.setQueryData(["library-view"], view),
		onError: () => queryClient.invalidateQueries({ queryKey: ["library-view"] }),
	});
	return { view: query.data ?? null, setView: set.mutate };
}

/**
 * A display preference kept in the database (e.g. how a list is sorted). `parse` turns what was
 * stored into a value, or null to use `fallback`.
 */
export function useUiSetting<T>(name: string, fallback: T, parse: (raw: unknown) => T | null) {
	const queryClient = useQueryClient();
	const key = ["ui-setting", name];
	const query = useQuery({ queryKey: key, queryFn: () => getUiSetting(name) });
	const set = useMutation({
		mutationFn: (next: T) => setUiSetting(name, next),
		onMutate: (next) => queryClient.setQueryData(key, next),
		onError: () => queryClient.invalidateQueries({ queryKey: key }),
	});
	const value = query.data === undefined ? fallback : (parse(query.data) ?? fallback);
	return [value, set.mutate] as const;
}

/** Tabs last picked in the song and album views, stored in the database. */
export function usePanelTabs() {
	const queryClient = useQueryClient();
	const query = useQuery({ queryKey: ["panel-tabs"], queryFn: getPanelTabs });
	const tabs = query.data ?? DEFAULT_PANEL_TABS;
	const set = useMutation({
		mutationFn: setPanelTabs,
		// A first load still in flight would land after this and undo the pick: drop it first.
		onMutate: async (next) => {
			await queryClient.cancelQueries({ queryKey: ["panel-tabs"] });
			queryClient.setQueryData(["panel-tabs"], next);
		},
		onError: () => queryClient.invalidateQueries({ queryKey: ["panel-tabs"] }),
	});
	const setTab = <K extends keyof PanelTabs>(which: K, value: PanelTabs[K]) => {
		const now = queryClient.getQueryData<PanelTabs>(["panel-tabs"]) ?? tabs;
		if (now[which] !== value) {
			set.mutate({ ...now, [which]: value });
		}
	};
	return { tabs, setTab };
}

/** Tags copied in the Files view, stored in the database. */
export function useTagClipboard() {
	const queryClient = useQueryClient();
	const query = useQuery({ queryKey: ["tag-clipboard"], queryFn: getTagClipboard });
	const set = useMutation({
		mutationFn: setTagClipboard,
		onMutate: (clip) => queryClient.setQueryData(["tag-clipboard"], clip),
		onError: () => queryClient.invalidateQueries({ queryKey: ["tag-clipboard"] }),
	});
	return { clip: query.data ?? null, setClip: set.mutate };
}

export function useTagsWrite() {
	const queryClient = useQueryClient();
	const { record } = useUndo();
	return useMutation({
		mutationFn: async ({ path, edits }: { path: TagPaths; edits: Record<string, string> }) => {
			// Remember the old values first so the edit can be undone.
			const before = await tagsPreview(path, edits).catch(() => null);
			const report = await tagsWrite(path, edits);
			const entry = before && undoTagWrite(before);
			if (entry && report.fixed > 0) {
				record(entry);
			}
			return report;
		},
		onSettled: async () => {
			await refreshAfterFsChange(queryClient);
			await queryClient.invalidateQueries({ queryKey: ["file-tags"] });
		},
	});
}

/**
 * Fetches and writes each cover in turn. One that cannot be fetched is reported, not thrown.
 * `previous` is what the rewritten songs held before.
 */
async function writeLookupCovers(covers: readonly CoverWrite[]): Promise<CoverReport> {
	const total: CoverReport = { fixed: 0, failed: [], previous: [] };
	for (const cover of covers) {
		try {
			const report = await tagsLookupCover(cover.paths, cover.release);
			total.fixed += report.fixed;
			total.failed.push(...report.failed);
			total.previous.push(...report.previous);
		} catch (e) {
			total.failed.push(...cover.paths.map((path) => ({ path, error: `Cover: ${String(e)}` })));
		}
	}
	if (covers.length > 0) {
		bumpArt();
	}
	return total;
}

/**
 * Writes what was taken from a lookup: each song's tags in one go, undoable as one edit, then
 * each cover, undoable as another. A cover that cannot be fetched is reported and does not stop
 * the rest.
 */
export function useLookupApply() {
	const queryClient = useQueryClient();
	const { record } = useUndo();
	return useMutation({
		mutationFn: async ({ changes, covers }: LookupWrite) => {
			const total: FixReport = { fixed: 0, failed: [] };
			if (changes.length > 0) {
				const report = await tagsWriteMany(
					changes.map((f) => ({
						path: f.path,
						edits: Object.fromEntries(f.changes.map((c) => [c.field, c.to ?? ""])),
					})),
				);
				const entry = undoTagWrite({ total: changes.length, files: changes });
				if (entry && report.fixed > 0) {
					record(entry);
				}
				total.fixed += report.fixed;
				total.failed.push(...report.failed);
			}
			const covered = await writeLookupCovers(covers);
			const coverUndo = undoCoverChange(covered.previous);
			if (coverUndo) {
				record(coverUndo);
			}
			total.fixed += covered.fixed;
			total.failed.push(...covered.failed);
			return total;
		},
		onSettled: async () => {
			await refreshAfterFsChange(queryClient);
			await queryClient.invalidateQueries({ queryKey: ["file-tags"] });
		},
	});
}

/**
 * Looks the songs at or under `path` up online. `attempt` 0 may answer from saved results; a
 * higher one asks again. Waits until `enabled`, since a lookup sends song names outside.
 */
export function useTagLookup(path: TagPaths, attempt: number, enabled: boolean) {
	return useQuery({
		queryKey: ["tag-lookup", path, attempt],
		queryFn: () => tagsLookup(path, attempt > 0),
		enabled,
		retry: false,
		staleTime: Number.POSITIVE_INFINITY,
		gcTime: 0,
	});
}

/** Sets a picture as the cover of every song at or under a path; Undo puts the old covers back. */
export function useTagsSetCover() {
	const queryClient = useQueryClient();
	const { record } = useUndo();
	return useMutation({
		mutationFn: async ({ path, image }: { path: TagPaths; image: Uint8Array }) => {
			const report = await tagsSetCover(path, image);
			const entry = undoCoverChange(report.previous);
			if (entry) {
				record(entry);
			}
			return report;
		},
		onSettled: () => refreshAfterFsChange(queryClient),
	});
}

/**
 * Finds releases of the album at `path` to choose a cover from. `attempt` 0 may answer from
 * saved results. Waits until `enabled`: it sends the album's name outside, so it is asked for.
 */
export function useCoverSearch(path: TagPaths, attempt: number, enabled: boolean) {
	return useQuery({
		queryKey: ["cover-search", path, attempt],
		queryFn: () => coverSearch(path, attempt > 0),
		enabled,
		retry: false,
		staleTime: Number.POSITIVE_INFINITY,
		gcTime: 0,
	});
}

/** Sets a release's front cover on every song at or under a path; Undo puts the old ones back. */
export function useLookupCoverSet() {
	const queryClient = useQueryClient();
	const { record } = useUndo();
	return useMutation({
		mutationFn: async ({ path, release }: { path: TagPaths; release: ReleaseId }) => {
			const report = await tagsLookupCover(path, release);
			const entry = undoCoverChange(report.previous);
			if (entry) {
				record(entry);
			}
			return report;
		},
		onSettled: () => refreshAfterFsChange(queryClient),
	});
}

/**
 * Files several songs under one artist and album, one after another; a file that fails is
 * reported and the rest carry on, as with `auditFix`.
 */
export function useAuditPlaceMany() {
	const queryClient = useQueryClient();
	return useMutation({
		mutationFn: async ({
			paths,
			artist,
			album,
		}: {
			paths: readonly string[];
			artist: string;
			album: string;
		}): Promise<FixReport> => {
			const report: { fixed: number; failed: FixReport["failed"] } = { fixed: 0, failed: [] };
			for (const path of paths) {
				try {
					await auditPlace(path, artist, album);
					report.fixed += 1;
				} catch (e) {
					report.failed.push({ path, error: String(e) });
				}
			}
			return report;
		},
		onSettled: () => refreshAfterFsChange(queryClient),
	});
}

export function useAuditPlace() {
	const queryClient = useQueryClient();
	return useMutation({
		mutationFn: ({ path, artist, album }: { path: string; artist: string; album: string }) =>
			auditPlace(path, artist, album),
		onSettled: () => refreshAfterFsChange(queryClient),
	});
}

/** Which services are switched on. A service never switched is on once it is set up. */
export function useServices() {
	const queryClient = useQueryClient();
	const flags = useQuery({ queryKey: ["services"], queryFn: serviceFlags });
	const set = useMutation({
		mutationFn: ({ id, enabled }: { id: ServiceId; enabled: boolean }) =>
			setServiceEnabled(id, enabled),
		onSuccess: () => queryClient.invalidateQueries({ queryKey: ["services"] }),
	});
	return {
		isEnabled: (id: ServiceId, configured: boolean) => {
			const flag = flags.data?.[id];
			return flag === undefined ? configured : flag === "on";
		},
		setEnabled: (id: ServiceId, enabled: boolean) => set.mutate({ id, enabled }),
	};
}

/** The Discogs token: whether one is saved, and saving or forgetting it. */
export function useDiscogsToken() {
	const queryClient = useQueryClient();
	const saved = useQuery({ queryKey: ["discogs-token"], queryFn: discogsTokenSaved });
	const done = () => queryClient.invalidateQueries({ queryKey: ["discogs-token"] });
	const save = useMutation({ mutationFn: discogsTokenSave, onSuccess: done });
	const forget = useMutation({ mutationFn: discogsTokenForget, onSuccess: done });
	return { reading: saved.isPending, saved: saved.data ?? false, save, forget };
}

/** Tag database edits. Library tags live in the database; the rest rewrite the songs' files. */
export function useTagDatabaseOps(field: string | "library") {
	const queryClient = useQueryClient();
	const done = async () => {
		await refreshAfterFsChange(queryClient);
		await queryClient.invalidateQueries({ queryKey: ["file-tags"] });
		if (field === "library") {
			await refreshAfterTagMove(queryClient);
		}
	};
	const create = useMutation({
		mutationFn: async (name: string) => {
			if (field === "library") {
				await tagTracks(name, []);
			} else {
				await tagValueCreate(field, name);
			}
		},
		onSettled: done,
	});
	/** Renames, merges or (to `null`) deletes values; `refresh` reads again what it changed. */
	const migrate = useCallback(
		async ({ from, to }: { from: string[]; to: string | null }): Promise<FixReport | null> => {
			if (field === "library") {
				await migrateLibraryTags(from, to);
				return null;
			}
			return tagValuesMigrate(field, from, to);
		},
		[field],
	);
	return { create, migrate, refresh: done };
}
