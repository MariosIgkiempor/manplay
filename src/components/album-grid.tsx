import { Play } from "lucide-react";
import { useCallback } from "react";
import { AddToPlaylistMenu } from "#/components/add-to-playlist-menu.tsx";
import { AlbumArt } from "#/components/album-art.tsx";
import { ArtistLinks } from "#/components/artist-links.tsx";
import { LoadMore } from "#/components/load-more.tsx";
import { EmptyState } from "#/components/page.tsx";
import { SyncBadge } from "#/components/sync-badge.tsx";
import { usePlayer } from "#/context/player-context.ts";
import { type Album, syncState } from "#/lib/albums.ts";
import { songsDrag, startDrag, useCarried } from "#/lib/drag-drop.ts";
import {
	GROW_CELL_ATTRIBUTE,
	GROW_FROM_ATTRIBUTE,
	GROW_OPENER_ATTRIBUTE,
} from "#/lib/grow-card.ts";
import { useListMotion } from "#/lib/list-motion.ts";
import { GRID_PAGE_SIZE, useProgressive } from "#/lib/use-progressive.ts";
import { GRID_ITEM_ATTRIBUTE, useTileGridKeys } from "#/lib/use-tile-grid-keys.ts";

interface Props {
	albums: readonly Album[];
	targetCount: number;
	onOpen: (album: Album) => void;
}

function AlbumTile({
	album,
	targetCount,
	onOpen,
	carried,
}: {
	album: Album;
	targetCount: number;
	onOpen: () => void;
	/** Dimmed: dragged away to a playlist or tag, and not dropped yet. */
	carried: boolean;
}) {
	const player = usePlayer();
	return (
		<AddToPlaylistMenu
			tracks={album.tracks}
			label={`${album.album} · ${album.tracks.length} songs`}
		>
			{/* Lifts a little under the pointer; the cover grows inside its frame and Play rises in. */}
			{/* The whole album drags onto a playlist or tag in the sidebar. */}
			<div
				className="group min-w-0 transition-opacity duration-150"
				data-carried={carried}
				{...{ [GROW_CELL_ATTRIBUTE]: "" }}
				onPointerDown={(e) =>
					startDrag(e, {
						origin: e.currentTarget,
						payload: () => songsDrag(album.tracks, { key: album.key, name: album.album }),
					})
				}
			>
				<div className="relative transition-transform duration-200 ease-out group-hover:-translate-y-0.5 motion-reduce:transition-none motion-reduce:group-hover:translate-y-0">
					<button
						type="button"
						className="block w-full overflow-hidden rounded-lg border border-hairline shadow-black/40 shadow-sm outline-none transition-[box-shadow,scale] duration-200 ease-out focus-visible:ring-2 focus-visible:ring-ring/60 active:scale-[0.98] group-hover:shadow-xl motion-reduce:transition-none"
						onClick={onOpen}
						onDoubleClick={() => player.play(album.tracks, 0)}
						aria-label={`Open ${album.album}`}
						{...{ [GRID_ITEM_ATTRIBUTE]: "" }}
					>
						<span className="block" {...{ [GROW_FROM_ATTRIBUTE]: "" }}>
							<AlbumArt
								trackId={album.coverTrackId}
								className="w-full transition-[scale] duration-500 ease-out group-hover:scale-[1.04] motion-reduce:transition-none motion-reduce:group-hover:scale-100"
							/>
						</span>
					</button>
					<button
						type="button"
						aria-label={`Play ${album.album}`}
						className="absolute right-2 bottom-2 flex size-10 translate-y-1.5 scale-90 items-center justify-center rounded-full bg-primary text-primary-foreground opacity-0 shadow-lg transition duration-200 ease-out hover:scale-105 focus-visible:translate-y-0 focus-visible:scale-100 focus-visible:opacity-100 active:scale-95 group-hover:translate-y-0 group-hover:scale-100 group-hover:opacity-100 motion-reduce:translate-y-0 motion-reduce:transition-none"
						onClick={() => player.play(album.tracks, 0)}
					>
						<Play className="size-5" />
					</button>
				</div>
				<div className="mt-2 flex items-start justify-between gap-2">
					<div className="min-w-0">
						<button
							type="button"
							className="block max-w-full truncate text-left font-medium text-sm hover:underline"
							data-hint={album.album}
							onClick={onOpen}
							{...{ [GROW_OPENER_ATTRIBUTE]: "" }}
						>
							{album.album}
						</button>
						<div className="truncate text-muted-foreground text-xs">
							<ArtistLinks artist={album.artist} />
						</div>
					</div>
					<SyncBadge state={syncState(album.tracks, targetCount)} />
				</div>
			</div>
		</AddToPlaylistMenu>
	);
}

export function AlbumGrid({ albums, targetCount, onOpen }: Props) {
	const { shown, more, loadMore } = useProgressive(albums, (a) => a.key, GRID_PAGE_SIZE);
	const carried = useCarried();
	const carriedAlbum = carried?.type === "songs" ? carried.albumKey : null;
	const keys = useTileGridKeys({ more, loadMore });
	// Searching and sorting slide the tiles into their new places, across rows as well as down.
	const moveTiles = useListMotion();
	const { ref: gridRef } = keys;
	const tilesRef = useCallback(
		(grid: HTMLDivElement | null) => {
			gridRef.current = grid;
			return moveTiles(grid);
		},
		[gridRef, moveTiles],
	);
	if (albums.length === 0) {
		return (
			<EmptyState kind="search" title="No albums">
				Clear the search to see everything.
			</EmptyState>
		);
	}
	return (
		<>
			<div
				ref={tilesRef}
				{...keys.props}
				className="grid grid-cols-[repeat(auto-fill,minmax(min(10rem,42%),1fr))] gap-x-4 gap-y-6"
			>
				{shown.map((a) => (
					<AlbumTile
						key={a.key}
						album={a}
						targetCount={targetCount}
						onOpen={() => onOpen(a)}
						carried={a.key === carriedAlbum}
					/>
				))}
			</div>
			<LoadMore more={more} onMore={loadMore} />
		</>
	);
}
