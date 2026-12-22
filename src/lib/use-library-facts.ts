import { notifyManager, useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { useSyncExternalStore } from "react";
import { listPlaylists, usbExportSelection } from "#/lib/api.ts";
import { extraCopies } from "#/lib/duplicates.ts";
import {
	CUES_KEY_PREFIX,
	cuesHaveHotCue,
	useDuplicates,
	useLibraryHome,
	useLibraryRoot,
	useSyncHistory,
	useTracks,
} from "#/lib/queries.ts";
import { isGroupByFolder, smartRows } from "#/lib/smart-rows.ts";
import { hasRules } from "#/lib/smart-rules.ts";
import type { LibraryFacts } from "#/lib/tutorial.ts";
import { useLibraryTags } from "#/lib/use-library-tags.ts";
import { useSmartPlaylists, useSmartTree } from "#/lib/use-smart.ts";
import { useUsbDrives } from "#/lib/use-usb.ts";

/** How many songs have a hot cue among those whose cues were read (the deck reads a song's). */
function useSongsWithCues(): number {
	const cache = useQueryClient().getQueryCache();
	const count = () =>
		cache.findAll({ queryKey: CUES_KEY_PREFIX }).filter((query) => cuesHaveHotCue(query.state.data))
			.length;
	return useSyncExternalStore(
		// Batched, as the cache also tells of a query added while another component is rendering.
		(notify) => cache.subscribe(notifyManager.batchCalls(notify)),
		count,
	);
}

/** How many plugged-in drives something was exported to; `undefined` until that is known. */
function useDrivesExported(drives: readonly { id: string }[] | undefined): number | undefined {
	const saved = useQueries({
		queries: (drives ?? []).map((drive) => ({
			queryKey: ["usb-export-selection", drive.id],
			queryFn: () => usbExportSelection(drive.id),
		})),
	});
	if (drives === undefined || saved.some((query) => query.isPending)) {
		return undefined;
	}
	return saved.filter((query) => query.data !== null && query.data !== undefined).length;
}

/** What the tutorial's chapters read from the library; `null` until every part has loaded. */
export function useLibraryFacts(): LibraryFacts | null {
	const root = useLibraryRoot();
	const tracks = useTracks();
	const tags = useLibraryTags();
	const playlists = useQuery({ queryKey: ["playlists"], queryFn: listPlaylists });
	const smart = useSmartPlaylists();
	const smartTree = useSmartTree();
	const syncRuns = useSyncHistory();
	const home = useLibraryHome();
	const drivesQuery = useUsbDrives();
	// A computer that cannot list its drives has none, so the first launch is not held up.
	const drives = drivesQuery.isError ? [] : drivesQuery.data;
	const drivesExported = useDrivesExported(drives);
	const duplicates = useDuplicates();
	const songsWithCues = useSongsWithCues();

	if (
		root.data === undefined ||
		tracks.data === undefined ||
		tags.data === undefined ||
		playlists.data === undefined ||
		smart.data === undefined ||
		smartTree.data === undefined ||
		syncRuns.data === undefined ||
		home.data === undefined ||
		drives === undefined ||
		drivesExported === undefined ||
		duplicates.data === undefined
	) {
		return null;
	}
	return {
		libraryFolderChosen: root.data !== null,
		songs: tracks.data.length,
		analysedSongs: tracks.data.filter((track) => track.analyzed).length,
		songsWithCues,
		songsWithEditedGrid: tracks.data.filter((track) => track.edited.grid).length,
		songsWithoutAlbum: tracks.data.filter((track) => track.album === "").length,
		keptSongs: tracks.data.filter((track) => track.kept).length,
		songTags: tracks.data.reduce((sum, track) => sum + track.tags.length, 0),
		duplicateCopies: extraCopies(duplicates.data),
		tags: tags.data.length,
		tagsWithSongs: tags.data.filter((tag) => tag.trackCount > 0).length,
		tagsWithIcon: tags.data.filter((tag) => tag.icon !== null).length,
		playlists: playlists.data.length,
		playlistsWithSongs: playlists.data.filter((playlist) => playlist.trackCount > 0).length,
		smartPlaylists: smart.data.length,
		smartPlaylistsWithRules: smart.data.filter((playlist) => hasRules(playlist.rules)).length,
		smartPlaylistsFromTemplate: smart.data.filter(({ naming }) => naming.kind === "template")
			.length,
		groupByFolders: smartRows(smartTree.data).filter(({ node }) => isGroupByFolder(node)).length,
		finishedSyncRuns: syncRuns.data.filter((run) => run.failed === 0).length,
		inRemoteLibrary: home.data.kind === "target",
		usbDrives: drives.length,
		usbDrivesExported: drivesExported,
	};
}
