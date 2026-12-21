import { useNavigate } from "@tanstack/react-router";
import { ArrowRight, CircleArrowDown, Clock, Cloud, Disc3, Music, Play, X } from "lucide-react";
import { createContext, type ReactNode, useContext, useState } from "react";
import { AlbumArt } from "#/components/album-art.tsx";
import { ArtistLinks } from "#/components/artist-links.tsx";
import { CreditLine } from "#/components/credit-line.tsx";
import { type MenuEntry, RowMenu } from "#/components/menu.tsx";
import { PlaceNumber } from "#/components/place-number.tsx";
import { SyncBadge } from "#/components/sync-badge.tsx";
import { TagName } from "#/components/tag-icon.tsx";
import { KeyChip } from "#/components/vinyl/key-chip.tsx";
import { useDetail, useDetailNav } from "#/context/detail-context.ts";
import { usePlayer } from "#/context/player-context.ts";
import { albumKey, syncState } from "#/lib/albums.ts";
import { pathArtUrl } from "#/lib/api.ts";
import { holdingSongs } from "#/lib/destination-role.ts";
import { clock } from "#/lib/format.ts";
import { formatBpm } from "#/lib/musical-key.ts";
import { listNames } from "#/lib/names.ts";
import { useDevice, useSyncTargets, useTracks } from "#/lib/queries.ts";
import { type SongFacts, type SongLike, songFacts } from "#/lib/song-facts.ts";
import { cn } from "#/lib/utils.ts";
import { FIGURE } from "#/lib/vinyl.ts";

const SongContext = createContext<SongFacts | null>(null);

/** A tag's name moving aside for its × while the chip is pointed at, by half the ×'s room. */
const TAG_MAKES_ROOM =
	"transition-[translate] motion-pop group-focus-within/tag:-translate-x-1.5 group-hover/tag:-translate-x-1.5 pointer-coarse:-translate-x-1.5 motion-reduce:transition-none";

function useSong(): SongFacts {
	const song = useContext(SongContext);
	if (song === null) {
		throw new Error("A song's parts go inside <Song>");
	}
	return song;
}

/**
 * One song, for the parts inside it to show: `<Song song={track}><Song.Cover /><Song.Names />
 * </Song>`. Takes any of the app's song types as it comes.
 */
export function Song({ song, children }: { song: SongLike; children: ReactNode }) {
	return <SongContext.Provider value={songFacts(song)}>{children}</SongContext.Provider>;
}

const COVER = {
	sm: "size-7 rounded",
	md: "size-9 rounded-md",
	lg: "size-12 rounded-md",
};

function DriveCover({ file, box }: { file: string; box: string }) {
	const [failed, setFailed] = useState(false);
	if (failed) {
		return <NoCover box={box} />;
	}
	return (
		<img
			src={pathArtUrl(file)}
			alt=""
			loading="lazy"
			draggable={false}
			className={cn(box, "bg-muted object-cover")}
			onError={() => setFailed(true)}
		/>
	);
}

function NoCover({ box }: { box: string }) {
	return (
		<span className={cn(box, "grid place-items-center bg-muted text-muted-foreground")}>
			<Music className="size-1/2 max-h-4 max-w-4" />
		</span>
	);
}

/**
 * The song's cover: the library's, else the one in a drive's file, else a note on a tile.
 * `children` are laid over it, such as a tick on a chosen song.
 */
function SongCover({
	size = "lg",
	box: boxClass,
	className,
	children,
}: {
	size?: keyof typeof COVER;
	/** Classes for the cover itself, over its size: one that grows on a phone, say. */
	box?: string;
	className?: string;
	children?: ReactNode;
}) {
	const { trackId, file } = useSong();
	const box = cn("shrink-0 overflow-hidden", COVER[size], boxClass);
	let cover = <NoCover box={box} />;
	if (trackId !== null) {
		cover = <AlbumArt trackId={trackId} className={box} />;
	} else if (file !== null) {
		cover = <DriveCover file={file} box={box} />;
	}
	return (
		<span className={cn("relative block shrink-0", className)}>
			{cover}
			{children}
		</span>
	);
}

/**
 * The song's title on one line. `children` stand in for it, such as a field to rename it. Pointing
 * at it shows the whole title, or `hint` in a row whose own hint says what pressing it does. A list
 * that sets its titles apart styles `[data-song-title]` inside its rows.
 */
function SongTitle({
	hint,
	className,
	children,
}: {
	hint?: string;
	className?: string;
	children?: ReactNode;
}) {
	const { title } = useSong();
	return (
		<span
			className={cn("block min-w-0 truncate text-sm", className)}
			data-hint={hint ?? title}
			data-song-title
		>
			{children ?? title}
		</span>
	);
}

function AlbumLink({ artist, album }: { artist: string; album: string }) {
	const go = useDetailNav();
	return (
		<span className="flex min-w-0 shrink items-center gap-1">
			<Disc3 aria-hidden="true" className="size-3 shrink-0 opacity-60" />
			<button
				type="button"
				data-hint={`Open ${album}`}
				className="max-w-full truncate text-left hover:text-foreground hover:underline"
				onClick={(e) => {
					e.stopPropagation();
					go({ kind: "album", key: albumKey(artist, album) });
				}}
			>
				{album}
			</button>
		</span>
	);
}

/**
 * Who the song is by and what it is on, small and quiet under its title. With `links` each name
 * opens its artist or album, for a pointer; a finger's tap goes to the row instead.
 */
function SongCredit({ links = false, className }: { links?: boolean; className?: string }) {
	const { artist, album, trackId } = useSong();
	if (!links || trackId === null) {
		return <CreditLine artist={artist} album={album} className={className} />;
	}
	if (artist === "" && album === "") {
		return null;
	}
	return (
		<span
			className={cn(
				"flex min-w-0 items-center gap-2 text-muted-foreground text-xs pointer-coarse:[&_button]:pointer-events-none",
				className,
			)}
		>
			{artist !== "" && <ArtistLinks artist={artist} icon />}
			{album !== "" && <AlbumLink artist={artist} album={album} />}
		</span>
	);
}

/** Who the song is by alone, small and quiet: for a row where its album would be noise. */
function SongArtist({ className }: { className?: string }) {
	const { artist } = useSong();
	return (
		artist !== "" && (
			<span className={cn("block min-w-0 truncate text-muted-foreground text-xs", className)}>
				{listNames(artist)}
			</span>
		)
	);
}

/** What the song is on, opening its album; nothing when it is on none. */
function SongAlbum() {
	const { artist, album } = useSong();
	return album !== "" && <AlbumLink artist={artist} album={album} />;
}

/**
 * The title over who it is by, in the room left in a row. `children` stand in for the two lines,
 * such as a bold title over the artist alone.
 */
function SongNames({
	links = false,
	className,
	children,
}: {
	links?: boolean;
	className?: string;
	children?: ReactNode;
}) {
	return (
		<span className={cn("min-w-0 flex-1 leading-tight", className)}>
			{children ?? (
				<>
					<SongTitle />
					<SongCredit links={links} className="mt-0.5" />
				</>
			)}
		</span>
	);
}

/** "Title · Artist" on one line, for a song named in a sentence or a short list. */
function SongInline({ className }: { className?: string }) {
	const { title, artist } = useSong();
	return (
		<span className={cn("block min-w-0 truncate", className)}>
			{title}
			{artist !== "" && <span className="text-muted-foreground"> · {listNames(artist)}</span>}
		</span>
	);
}

/** The song's tempo, "–" when it is not known. Sized to the text around it, as every figure is. */
function SongBpm({ className }: { className?: string }) {
	const { bpm } = useSong();
	return (
		<span className={cn(FIGURE, bpm === null && "text-muted-foreground", className)}>
			{bpm === null ? "–" : formatBpm(bpm)}
		</span>
	);
}

/** The song's key on its chip. When it is not known: `children`, such as "–" in a column, or nothing. */
function SongKey({ className, children }: { className?: string; children?: ReactNode }) {
	const { key } = useSong();
	return key ? <KeyChip musicalKey={key} className={className} /> : (children ?? null);
}

/**
 * BPM and key, the two figures a DJ checks: side by side, or stacked with `flex-col`. Nothing
 * when neither is known. `children` stand in for them, such as fields that edit them.
 */
function SongFigures({ className, children }: { className?: string; children?: ReactNode }) {
	const { bpm, key } = useSong();
	if (children === undefined && bpm === null && key === null) {
		return null;
	}
	return (
		<span className={cn("inline-flex shrink-0 items-center gap-1.5", className)}>
			{children ?? (
				<>
					<SongBpm />
					<SongKey />
				</>
			)}
		</span>
	);
}

/** How long the song plays. */
function SongLength({ className }: { className?: string }) {
	const { seconds } = useSong();
	return (
		<span className={cn("flex items-center gap-1 text-muted-foreground text-xs", className)}>
			<Clock aria-hidden="true" className="size-3 opacity-60" />
			<span className={FIGURE}>{seconds === null ? "–" : clock(seconds)}</span>
		</span>
	);
}

/** The song's tags as chips. */
function SongTags({ className }: { className?: string }) {
	const { tags } = useSong();
	if (tags.length === 0) {
		return null;
	}
	return (
		<span className={cn("flex min-w-0 flex-wrap gap-1", className)}>
			{tags.map((tag) => (
				<span
					key={tag}
					className="inline-flex max-w-full items-center rounded-md bg-muted px-1.5 py-0.5 text-muted-foreground text-xs"
				>
					<TagName name={tag} label={tag} />
				</span>
			))}
		</span>
	);
}

/**
 * The song's tags as chips that lead somewhere: a click opens the tag's page, a right-click its
 * menu. With `onRemove`, each has a × that takes it off the song.
 */
function SongTagLinks({ onRemove }: { onRemove?: ((tag: string) => void) | undefined }) {
	const { tags } = useSong();
	const navigate = useNavigate();
	const { close } = useDetail();
	const player = usePlayer();
	const library = useTracks().data ?? [];
	const openTag = (tag: string) => {
		close();
		void navigate({ to: "/tags/$", params: { _splat: tag } });
	};
	// A tag also covers the tags under it, as the tag's page does.
	const tagged = (tag: string) =>
		library.filter((t) => t.tags.some((own) => own === tag || own.startsWith(`${tag}/`)));
	const menuFor = (tag: string): MenuEntry[] => [
		{ label: "Go to tag", icon: <ArrowRight />, onSelect: () => openTag(tag) },
		{ label: "Play songs tagged", icon: <Play />, onSelect: () => player.play(tagged(tag), 0) },
		"separator",
		onRemove && {
			label: "Remove from this song",
			icon: <X />,
			destructive: true,
			onSelect: () => onRemove(tag),
		},
	];
	if (tags.length === 0) {
		return null;
	}
	return (
		<div className="flex min-w-0 flex-wrap gap-1">
			{tags.map((tag) => (
				// A right-click on a tag is about the tag, not the menu of what it is on.
				// biome-ignore lint/a11y/noStaticElementInteractions: only keeps the song's menu shut
				<span key={tag} className="contents" onContextMenu={(e) => e.stopPropagation()}>
					<RowMenu
						label={tag}
						items={menuFor(tag)}
						render={<span />}
						className="group/tag relative inline-flex max-w-full items-center rounded-md bg-muted px-2 py-0.5 text-muted-foreground text-xs"
					>
						<button
							type="button"
							className={cn(
								"truncate hover:text-foreground hover:underline",
								onRemove && TAG_MAKES_ROOM,
							)}
							onClick={(e) => {
								e.stopPropagation();
								openTag(tag);
							}}
						>
							<TagName name={tag} label={tag} />
						</button>
						{onRemove && (
							<button
								type="button"
								aria-label={`Remove tag ${tag}`}
								// Out of sight until the chip is pointed at or reached by keyboard: a list
								// of songs is not a list of delete buttons. It takes no room, so the name
								// sits in the middle of its chip until then.
								className="absolute inset-y-0 right-1 translate-x-1.5 pointer-coarse:translate-x-0 opacity-0 pointer-coarse:opacity-100 transition-[translate,opacity] motion-pop hover:text-foreground focus-visible:translate-x-0 focus-visible:opacity-100 group-hover/tag:translate-x-0 group-hover/tag:opacity-100 motion-reduce:transition-none"
								onClick={(e) => {
									e.stopPropagation();
									onRemove(tag);
								}}
								onDoubleClick={(e) => e.stopPropagation()}
							>
								×
							</button>
						)}
					</RowMenu>
				</span>
			))}
		</div>
	);
}

/**
 * Marks the library songs that stand apart by where they play from: where songs have files, those
 * that stream from the shared library's destination; where all of them stream, those kept here.
 */
function SongKept() {
	const { fileState, kept } = useSong();
	const { songs } = useDevice();
	if (fileState === null) {
		return null;
	}
	if (songs === "streamed") {
		return kept ? (
			<span role="img" aria-label="Kept on this phone" className="shrink-0 text-success">
				<CircleArrowDown aria-hidden="true" className="size-3.5" />
			</span>
		) : null;
	}
	if (fileState === "here") {
		return null;
	}
	return (
		<span
			role="img"
			aria-label="Streamed"
			data-hint="Streamed from the shared library. Right-click to keep it on this device."
			className="shrink-0 text-muted-foreground"
		>
			<Cloud aria-hidden="true" className="size-3.5" />
		</span>
	);
}

/** How far the song is on the places that hold songs; nothing where there are none. */
function SongSync({ className }: { className?: string }) {
	const { syncedCount } = useSong();
	const places = holdingSongs(useSyncTargets().data ?? []).length;
	if (syncedCount === null) {
		return null;
	}
	return <SyncBadge state={syncState([{ syncedCount }], places)} className={className} />;
}

Song.Cover = SongCover;
Song.Title = SongTitle;
Song.Credit = SongCredit;
Song.Artist = SongArtist;
Song.Album = SongAlbum;
Song.Names = SongNames;
Song.Inline = SongInline;
Song.Bpm = SongBpm;
Song.Key = SongKey;
Song.Figures = SongFigures;
Song.Length = SongLength;
Song.Tags = SongTags;
Song.TagLinks = SongTagLinks;
Song.Kept = SongKept;
/** The song's place in a list's own order, counted from `index` 0. */
Song.Number = PlaceNumber;
Song.Sync = SongSync;
