import { ArchiveRestore, FolderOpen, Music, RefreshCw } from "lucide-react";
import { useMemo } from "react";
import { AlbumGrid } from "#/components/album-grid.tsx";
import { ArtistGrid } from "#/components/artist-grid.tsx";
import { LibrarySongs } from "#/components/library-songs.tsx";
import { EmptyState } from "#/components/page.tsx";
import { SongList } from "#/components/song-list.tsx";
import { SortMenu } from "#/components/sort-menu.tsx";
import { Stat, StatusBar } from "#/components/status-bar.tsx";
import { Button } from "#/components/ui/button.tsx";
import type { View } from "#/components/view-toggle.tsx";
import type { groupAlbums } from "#/lib/albums.ts";
import type { Track } from "#/lib/api.ts";
import { groupArtists, ownNamesFirst } from "#/lib/artists.ts";
import type { LibrarySorts } from "#/lib/library-sorts.ts";
import { PAGE_BODY } from "#/lib/page-layout.ts";
import { ALBUM_SORTS, ARTIST_SORTS, SONG_SORTS, sortArtists, sortSongs } from "#/lib/sorting.ts";
import { tourTarget } from "#/lib/tutorial-script.ts";
import { usePhoneLayout } from "#/lib/use-phone-layout.ts";

/** The sort menu for whichever view the library shows. */
export function LibrarySortMenu({
	view,
	sorts,
	segment = false,
}: {
	view: View;
	sorts: LibrarySorts;
	/** Shown at the search bar's right end, as full-height as the field and rounded like it. */
	segment?: boolean;
}) {
	const className = segment ? "h-full rounded-md px-2.5 text-sm" : undefined;
	if (view === "albums") {
		return (
			<SortMenu
				options={ALBUM_SORTS}
				value={sorts.albums}
				onChange={sorts.setAlbums}
				className={className}
			/>
		);
	}
	if (view === "artists") {
		return (
			<SortMenu
				options={ARTIST_SORTS}
				value={sorts.artists}
				onChange={sorts.setArtists}
				className={className}
			/>
		);
	}
	return (
		<SortMenu
			options={SONG_SORTS}
			value={sorts.songs}
			onChange={sorts.setSongs}
			className={className}
		/>
	);
}

export function LibraryList({
	view,
	albums,
	tracks,
	query,
	text,
	targetCount,
	sorts,
	onOpen,
	onOpenArtist,
}: {
	view: View;
	albums: ReturnType<typeof groupAlbums>;
	/** The songs the search lets through. */
	tracks: Track[];
	/** What the search holds, said by the needle when nothing matches. */
	query: string;
	/** Its typed words, without the filters picked. */
	text: string;
	targetCount: number;
	sorts: LibrarySorts;
	onOpen: (albumKey: string) => void;
	onOpenArtist: (name: string) => void;
}) {
	const phone = usePhoneLayout();
	const artists = useMemo(() => {
		const sorted = sortArtists(groupArtists(tracks), sorts.artists);
		return phone ? ownNamesFirst(sorted, text) : sorted;
	}, [tracks, sorts.artists, phone, text]);
	// Sorted only while the songs are shown.
	const songs = useMemo(
		() => (view === "songs" ? sortSongs(tracks, sorts.songs) : tracks),
		[view, tracks, sorts.songs],
	);
	if (tracks.length === 0) {
		return <EmptyState kind="search" query={query} title="No songs match" />;
	}
	if (view === "artists") {
		return (
			<>
				<div className={PAGE_BODY}>
					<ArtistGrid artists={artists} onOpen={(a) => onOpenArtist(a.name)} />
				</div>
				<StatusBar>
					<Stat label="Artists" value={artists.length} />
					<Stat label="Songs" value={tracks.length} />
				</StatusBar>
			</>
		);
	}
	return view === "albums" ? (
		<>
			<div className={PAGE_BODY}>
				<AlbumGrid albums={albums} targetCount={targetCount} onOpen={(a) => onOpen(a.key)} />
			</div>
			<StatusBar>
				<Stat label="Albums" value={albums.length} />
				<Stat label="Songs" value={tracks.length} />
			</StatusBar>
		</>
	) : (
		<LibrarySongs songs={songs}>
			<SongList.Rows />
		</LibrarySongs>
	);
}

/** The library before it has songs: no folder chosen yet, or a folder without music in it. */
export function LibraryEmpty({
	hasRoot,
	scanning,
	onPick,
	onRescan,
	onRestore,
}: {
	hasRoot: boolean;
	scanning: boolean;
	onPick: () => void;
	onRescan: () => void;
	/** Goes to where a Backup is chosen. */
	onRestore: () => void;
}) {
	if (scanning) {
		return <EmptyState kind="loading" title="Reading your music folder…" />;
	}
	if (hasRoot) {
		return (
			<EmptyState
				icon={<Music />}
				title="No songs in this folder yet"
				action={
					<div className="flex gap-2">
						<Button onClick={onRescan}>
							<RefreshCw /> Rescan
						</Button>
						<Button variant="outline" onClick={onPick}>
							<FolderOpen /> Choose another folder
						</Button>
					</div>
				}
			/>
		);
	}
	return (
		<EmptyState
			icon={<FolderOpen />}
			title="Choose your music folder"
			action={
				<div className="flex gap-2">
					<Button onClick={onPick} {...tourTarget("library-choose")}>
						<FolderOpen /> Choose folder
					</Button>
					<Button variant="outline" onClick={onRestore}>
						<ArchiveRestore /> Restore from a Backup
					</Button>
				</div>
			}
		>
			Songs stay where they are.
		</EmptyState>
	);
}
