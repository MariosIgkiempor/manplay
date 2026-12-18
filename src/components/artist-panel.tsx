import { Mic2 } from "lucide-react";
import { useMemo } from "react";
import { AlbumGrid } from "#/components/album-grid.tsx";
import { EmptyState, NotThere, Section } from "#/components/page.tsx";
import { Cover } from "#/components/page-header.tsx";
import { PANEL_ART, PanelHeader } from "#/components/panel-header.tsx";
import { SelectableTrackList } from "#/components/selectable-track-list.tsx";
import { useDetail } from "#/context/detail-context.ts";
import { groupAlbums } from "#/lib/albums.ts";
import { holdingSongs } from "#/lib/destination-role.ts";
import { splitNames } from "#/lib/names.ts";
import { albumFact, songFacts } from "#/lib/panel-facts.tsx";
import { useSyncTargets, useTracks } from "#/lib/queries.ts";

export function ArtistPanel({ name }: { name: string }) {
	const { push } = useDetail();
	const tracks = useTracks();
	const targets = useSyncTargets();
	const artistTracks = useMemo(
		() => (tracks.data ?? []).filter((t) => splitNames(t.artist).includes(name)),
		[tracks.data, name],
	);
	const albums = useMemo(() => groupAlbums(artistTracks), [artistTracks]);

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
					<Cover
						tracks={artistTracks}
						fallback={<Mic2 className="size-8" />}
						className={PANEL_ART}
					/>
				}
				tracks={artistTracks}
			/>
			<Section title="Albums" count={albums.length}>
				<AlbumGrid
					albums={albums}
					targetCount={holdingSongs(targets.data ?? []).length}
					onOpen={(a) => push({ kind: "album", key: a.key })}
				/>
			</Section>
			<Section title="Songs" count={artistTracks.length}>
				<SelectableTrackList tracks={artistTracks} hideArtist />
			</Section>
		</div>
	);
}
