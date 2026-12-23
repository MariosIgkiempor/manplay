import { useIsMutating, useQueries } from "@tanstack/react-query";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { RefreshCw } from "lucide-react";
import { type ReactNode, useCallback, useLayoutEffect, useMemo } from "react";
import { z } from "zod";
import { HeaderMenu, type HeaderMenuEntry } from "#/components/header-menu.tsx";
import { LibraryEmpty, LibraryList, LibrarySortMenu } from "#/components/library-parts.tsx";
import { useChooseSongsEntry } from "#/components/library-songs.tsx";
import { Loaded, SongsPlaceholder, TilesPlaceholder } from "#/components/loaded.tsx";
import { PageHeader } from "#/components/page-header.tsx";
import { RestoreOnLibrary } from "#/components/restore.tsx";
import { Screen } from "#/components/screen.tsx";
import { SearchPalette } from "#/components/search-palette.tsx";
import { ViewToggle } from "#/components/view-toggle.tsx";
import { useDetail } from "#/context/detail-context.ts";
import { groupAlbums } from "#/lib/albums.ts";
import { type LibraryView, playlistTracks, type Track } from "#/lib/api.ts";
import { groupArtists } from "#/lib/artists.ts";
import { holdingSongs } from "#/lib/destination-role.ts";
import { useLibrarySorts } from "#/lib/library-sorts.ts";
import { onDevice } from "#/lib/on-device.ts";
import { PAGE_BODY, PAGE_SIDES } from "#/lib/page-layout.ts";
import {
	SCAN_KEY,
	useDevice,
	useLibraryHome,
	useLibraryRoot,
	useLibraryView,
	useRestore,
	useScan,
	useSyncTargets,
	useTracks,
} from "#/lib/queries.ts";
import { useScreenState } from "#/lib/screen-memory.ts";
import {
	filterTracks,
	NO_SEARCH,
	ON_DEVICE_SEARCH,
	type OnDeviceIds,
	type PlaylistMembers,
	type SearchRules,
	searchRowParts,
} from "#/lib/search.ts";
import { partsText } from "#/lib/smart-rules.ts";
import { sortAlbums } from "#/lib/sorting.ts";
import { useSwapMotion } from "#/lib/use-swap-motion.ts";
import { cn } from "#/lib/utils.ts";

/** `?songs=onDevice` opens the songs kept on this device: the Songs tab, with that filter on. */
const librarySearchSchema = z.object({
	songs: z.literal("onDevice").optional().catch(undefined),
});

export const Route = createFileRoute("/")({
	validateSearch: (search: Record<string, unknown>): z.infer<typeof librarySearchSchema> =>
		librarySearchSchema.parse(search),
	component: Library,
});

/** Track ids of each playlist the search names, for filtering. */
function usePlaylistMembers(search: SearchRules): PlaylistMembers {
	const ids = search.rows.flatMap((row) =>
		row.kind === "playlists" ? row.playlists.map((p) => p.id) : [],
	);
	return useQueries({
		queries: ids.map((id) => ({
			queryKey: ["playlist-tracks", id],
			queryFn: () => playlistTracks(id),
		})),
		combine: (results) =>
			new Map(
				ids.flatMap((id, i) => {
					const tracks = results[i]?.data;
					return tracks ? [[id, new Set(tracks.map((t) => t.id))] as const] : [];
				}),
			),
	});
}

/** The header's `⋯`: Rescan where songs have a folder, and on a phone choosing songs. */
function libraryMenu({
	hasRoot,
	scanning,
	onRescan,
	chooseSongs,
}: {
	hasRoot: boolean;
	scanning: boolean;
	onRescan: () => void;
	chooseSongs: HeaderMenuEntry;
}): ReactNode {
	if (!(hasRoot || chooseSongs)) {
		return null;
	}
	return (
		<HeaderMenu
			entries={[
				chooseSongs,
				hasRoot && {
					label: scanning ? "Scanning…" : "Rescan",
					icon: <RefreshCw />,
					hint: "Look for added, changed and removed files",
					onSelect: onRescan,
					disabled: scanning,
				},
			]}
		/>
	);
}

/**
 * The tab shown: the saved one, Albums until it has loaded. Opened on the songs kept here, the
 * Songs tab shows without changing the saved one.
 */
function useShownView() {
	const saved = useLibraryView();
	const [opened, setOpened] = useScreenState<LibraryView | null>("opened", null);
	return {
		view: opened ?? saved.view ?? "albums",
		openSongs: useCallback(() => setOpened("songs"), [setOpened]),
		setView: (next: LibraryView) => {
			setOpened(null);
			saved.setView(next);
		},
	};
}

/** The songs on this device while the library is a Remote Library on a remote place. */
function useOnDeviceIds(tracks: readonly Track[] | undefined): OnDeviceIds {
	const { songs } = useDevice();
	const remote = useLibraryHome().data?.kind === "target";
	return useMemo(
		() => (remote ? onDevice(tracks ?? [], songs).ids : null),
		[remote, tracks, songs],
	);
}

function Library() {
	const detail = useDetail();
	const showOnDevice = Route.useSearch().songs === "onDevice";
	const { view, setView, openSongs } = useShownView();
	const swap = useSwapMotion(view, "folds-in");
	const [search, setSearch] = useScreenState("search", "");
	const [filters, setFilters] = useScreenState<SearchRules>("filters", NO_SEARCH);
	const navigate = useNavigate();
	// Read once, over what the tab remembers: dropped from the address so a removed filter stays removed.
	useLayoutEffect(() => {
		if (showOnDevice) {
			openSongs();
			setSearch("");
			setFilters(ON_DEVICE_SEARCH);
			void navigate({ to: "/", search: {}, replace: true, viewTransition: false });
		}
	}, [showOnDevice, navigate, openSongs, setSearch, setFilters]);

	const tracks = useTracks();
	const onDeviceIds = useOnDeviceIds(tracks.data);
	const targets = useSyncTargets();
	const targetCount = holdingSongs(targets.data ?? []).length;
	const root = useLibraryRoot();
	const restoring = (useRestore().data?.restore ?? null) !== null;
	const scan = useScan();
	// Also true while the automatic launch-time rescan is running.
	const scanning = useIsMutating({ mutationKey: SCAN_KEY }) > 0;

	const members = usePlaylistMembers(filters);
	// What the rules pick, then narrowed by the typed text: a smart playlist made of the rules
	// holds the first.
	const picked = useMemo(
		() => filterTracks(tracks.data ?? [], filters, "", members, onDeviceIds),
		[tracks.data, filters, members, onDeviceIds],
	);
	const visible = useMemo(
		() => filterTracks(picked, NO_SEARCH, search, members, null),
		[picked, search, members],
	);
	const sorts = useLibrarySorts();
	const artistCount = useMemo(() => groupArtists(visible).length, [visible]);
	const albums = useMemo(
		() => sortAlbums(groupAlbums(visible), sorts.albums),
		[visible, sorts.albums],
	);

	const hasRoot = typeof root.data === "string";
	const chooseSongs = useChooseSongsEntry(view === "songs" ? visible.length : 0);
	// Nothing to search or sort yet: say how to get songs in, instead of an empty list.
	const libraryEmpty = root.isSuccess && tracks.isSuccess && tracks.data.length === 0;

	return (
		<Screen
			header={
				<PageHeader
					title="Library"
					titleHint={root.data ?? undefined}
					actions={libraryMenu({
						hasRoot,
						scanning,
						onRescan: () => scan.mutate("saved"),
						chooseSongs,
					})}
					tabs={
						libraryEmpty ? undefined : (
							<ViewToggle
								view={view}
								onChange={setView}
								counts={{ albums: albums.length, songs: visible.length, artists: artistCount }}
							/>
						)
					}
					search={
						libraryEmpty ? undefined : (
							<SearchPalette
								search={filters}
								onSearch={setFilters}
								text={search}
								onText={setSearch}
								found={picked.length}
								onDevice={onDeviceIds}
								trailing={<LibrarySortMenu view={view} sorts={sorts} segment />}
							/>
						)
					}
				/>
			}
		>
			<div className={cn(PAGE_SIDES, "pt-4 empty:hidden")}>
				<RestoreOnLibrary
					onOpenTarget={(targetId) =>
						void navigate({ to: "/backups/$targetId", params: { targetId } })
					}
				/>
			</div>
			<Loaded
				queries={[tracks, root]}
				what="your library"
				placeholder={
					view === "songs" ? (
						<SongsPlaceholder />
					) : (
						<div className={PAGE_BODY}>
							<TilesPlaceholder round={view === "artists"} />
						</div>
					)
				}
			>
				{() =>
					libraryEmpty && restoring ? null : libraryEmpty ? (
						<LibraryEmpty
							hasRoot={hasRoot}
							scanning={scanning}
							onPick={() => scan.mutate("pick")}
							onRescan={() => scan.mutate("saved")}
							onRestore={() => void navigate({ to: "/backups/add", search: { restore: true } })}
						/>
					) : (
						<div key={view} className={cn("contents", swap)}>
							<LibraryList
								view={view}
								albums={albums}
								tracks={visible}
								query={[...filters.rows.map((row) => partsText(searchRowParts(row))), search.trim()]
									.filter(Boolean)
									.join(" ")}
								text={search}
								targetCount={targetCount}
								sorts={sorts}
								onOpen={(key) => detail.open({ kind: "album", key })}
								onOpenArtist={(name) => detail.open({ kind: "artist", name })}
							/>
						</div>
					)
				}
			</Loaded>
		</Screen>
	);
}
