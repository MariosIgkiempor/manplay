import { Mic2 } from "lucide-react";
import { useMemo } from "react";
import { AlbumArt } from "#/components/album-art.tsx";
import { AlbumGrid } from "#/components/album-grid.tsx";
import { LibrarySongs, SongsBar, useListedSongs } from "#/components/library-songs.tsx";
import { EmptyState, NotThere, Section } from "#/components/page.tsx";
import { Cover } from "#/components/page-header.tsx";
import { PANEL_ART, PanelHeader } from "#/components/panel-header.tsx";
import { SongList } from "#/components/song-list.tsx";
import { useDetail } from "#/context/detail-context.ts";
import { groupAlbums } from "#/lib/albums.ts";
import { groupArtists } from "#/lib/artists.ts";
import { holdingSongs } from "#/lib/destination-role.ts";
import { splitNames } from "#/lib/names.ts";
import { albumFact, songFacts } from "#/lib/panel-facts.tsx";
import { useSyncTargets, useTracks } from "#/lib/queries.ts";
import { usePhoneLayout } from "#/lib/use-phone-layout.ts";
import { cn } from "#/lib/utils.ts";

export function ArtistPanel({ name }: { name: string }) {
	const { push } = useDetail();
	const tracks = useTracks();
	const targets = useSyncTargets();
	const artistTracks = useMemo(
		() => (tracks.data ?? []).filter((t) => splitNames(t.artist).includes(name)),
		[tracks.data, name],
	);
	const phone = usePhoneLayout();
	const asListed = useMemo(
		() => groupArtists(artistTracks).find((artist) => artist.name === name),
		[artistTracks, name],
	);
	const albums = useMemo(() => groupAlbums(artistTracks), [artistTracks]);
	const listed = useListedSongs({ of: `artist:${name}`, songs: artistTracks });

	if (artistTracks.length === 0) {
		return tracks.isSuccess ? (
			<EmptyState title="No songs by this artist" />
		) : (
			<NotThere what="artist" read={tracks} />
		);
	}
	return (
		<div className="space-y-8 pb-8">
			<PanelHeader
				kind={
					<>
						<Mic2 /> Artist
					</>
				}
				title={name === "" ? "Unknown artist" : name}
				facts={[albumFact(albums.length), ...songFacts(artistTracks)]}
				art={
					phone && asListed ? (
						// As its tile in the Library, which it was opened from.
						<AlbumArt
							trackId={asListed.coverTrackId}
							className={cn(PANEL_ART, "rounded-full border shadow-none ring-0")}
						/>
					) : (
						<Cover
							tracks={artistTracks}
							fallback={<Mic2 className="size-8" />}
							className={PANEL_ART}
						/>
					)
				}
				tracks={artistTracks}
				plays={listed.shown}
			/>
			<Section title="Albums" count={albums.length}>
				<AlbumGrid
					albums={albums}
					targetCount={holdingSongs(targets.data ?? []).length}
					onOpen={(a) => push({ kind: "album", key: a.key })}
				/>
			</Section>
			<Section title="Songs" count={artistTracks.length}>
				<div>
					<SongsBar list={listed} pinned={false} />
					<LibrarySongs songs={listed.shown} empty={listed.noMatch}>
						<SongList.Rows>
							<SongList.Cover />
							<SongList.Lines>
								<SongList.Title />
								<SongList.Credit without="artist" />
								<SongList.Facts />
							</SongList.Lines>
						</SongList.Rows>
					</LibrarySongs>
				</div>
			</Section>
		</div>
	);
}
