import { useNavigate } from "@tanstack/react-router";
import {
	Activity,
	ArrowRight,
	Check,
	CircleArrowDown,
	Clock,
	Cloud,
	Disc3,
	KeyRound,
	ListChecks,
	ListStart,
	Pause,
	Play,
	X,
} from "lucide-react";
import {
	type KeyboardEvent,
	type MouseEvent,
	type ReactNode,
	type PointerEvent as ReactPointerEvent,
	useCallback,
	useContext,
	useEffect,
	useState,
} from "react";
import { AddToPlaylistMenu } from "#/components/add-to-playlist-menu.tsx";
import { AlbumArt } from "#/components/album-art.tsx";
import { ArtistLinks } from "#/components/artist-links.tsx";
import { InlineEdit, InlineInput } from "#/components/inline-edit.tsx";
import { LoadMore } from "#/components/load-more.tsx";
import { type MenuAction, type MenuEntry, RowMenu } from "#/components/menu.tsx";
import { MoreButton } from "#/components/more-button.tsx";
import { EmptyState } from "#/components/page.tsx";
import { FloatingBar } from "#/components/phone/selection-bar.tsx";
import { type SwipeAction, SwipeActions } from "#/components/phone/swipe-actions.tsx";
import { SyncBadge } from "#/components/sync-badge.tsx";
import { TagName } from "#/components/tag-icon.tsx";
import { Button } from "#/components/ui/button.tsx";
import { KeyChip } from "#/components/vinyl/key-chip.tsx";
import { SideNumber } from "#/components/vinyl/side-number.tsx";
import { BeatLoader } from "#/components/vinyl/states.tsx";
import { PanelScopeContext, useDetail, useDetailNav } from "#/context/detail-context.ts";
import { usePhoneNav } from "#/context/phone-nav.ts";
import { usePlayer } from "#/context/player-context.ts";
import { TrackOrderContext } from "#/context/track-order.ts";
import { albumKey, syncState } from "#/lib/albums.ts";
import type { Track } from "#/lib/api.ts";
import { type PlaylistName, stopChoosing, useChoosingSongs } from "#/lib/choosing-songs.ts";
import { carriedSongIds, songsDrag, startDrag, useCarried } from "#/lib/drag-drop.ts";
import { clock } from "#/lib/format.ts";
import {
	GROW_CELL_ATTRIBUTE,
	GROW_FROM_ATTRIBUTE,
	GROW_OPENER_ATTRIBUTE,
} from "#/lib/grow-card.ts";
import { KEY_LIST_ATTRIBUTE, typingKey } from "#/lib/keyboard.ts";
import { useListMotion } from "#/lib/list-motion.ts";
import { camelot, formatBpm, keyName, normalizeKey } from "#/lib/musical-key.ts";
import { isOnDevice } from "#/lib/on-device.ts";
import { PAGE_SIDES, ROW_CHOSEN, ROW_HOVER, ROW_RULE, ROWS } from "#/lib/page-layout.ts";
import { paintHandlers, useBrush, useInStroke } from "#/lib/paint-mode.ts";
import { askName, nonBlankName } from "#/lib/phone-name.ts";
import { setPhonePlayer } from "#/lib/phone-player-open.ts";
import { useDevice, useTracks } from "#/lib/queries.ts";
import { parseBpm } from "#/lib/track-fields.ts";
import { tourTarget } from "#/lib/tutorial-script.ts";
import { useAddToPlaylist } from "#/lib/use-add-to-playlist.ts";
import { useListKeys } from "#/lib/use-list-keys.ts";
import { usePhoneLayout, useTouch } from "#/lib/use-phone-layout.ts";
import { useProgressive } from "#/lib/use-progressive.ts";
import { useQueueing } from "#/lib/use-queueing.ts";
import { shortcutFor } from "#/lib/use-shortcuts.ts";
import type { InlineField } from "#/lib/use-track-edit.ts";
import type { TrackSelection } from "#/lib/use-track-selection.ts";
import { cn } from "#/lib/utils.ts";
import { FIGURE } from "#/lib/vinyl.ts";

interface Props {
	tracks: readonly Track[];
	targetCount: number;
	selection?: TrackSelection;
	onRemoveTag?: (track: Track, tag: string) => void;
	/** Saves an inline edit. Without it the BPM, key and title cells are read-only. */
	onEdit?: (track: Track, field: InlineField, value: string) => void;
	renderAction?: ((track: Track, index: number) => ReactNode) | undefined;
	/** Right-click items for where the list is, e.g. "Remove from playlist", for the songs it acts on. */
	menuExtra?: (tracks: readonly Track[]) => readonly MenuEntry[];
	/**
	 * Replaces the library's right-click menu with these items, for songs that are not library
	 * songs (e.g. on a USB drive). Gets the row's place in the list.
	 */
	rowMenu?: (track: Track, index: number) => readonly MenuEntry[];
	/** Row keys, when the same song can be listed twice; defaults to the track id. */
	rowKey?: (track: Track, index: number) => string | number;
	/** Hide the artwork column (e.g. inside an album view). */
	hideArt?: boolean;
	/** Hide the artist name under each title (e.g. inside an artist view). */
	hideArtist?: boolean;
	/** Hide the album column. */
	hideAlbum?: boolean;
	/** Shown when there are no tracks. */
	empty?: ReactNode;
	/**
	 * A song's place in the order the list is of, such as a playlist's, shown before it as a side
	 * number (A1, A2, ...) whichever way the list is sorted.
	 */
	placeOf?: ((track: Track) => number | undefined) | undefined;
}

const stop = (e: MouseEvent) => e.stopPropagation();

const PLAIN_CLICK = { shiftKey: false, metaKey: false, ctrlKey: false } as const;

interface Layout {
	/** Room for tag chips: hidden in the narrow split and drawer. */
	tags: boolean;
	/**
	 * Used with a finger: a tap on the row plays the song, the row's links and fields are plain
	 * text (they are in its menu), and a button opens the menu.
	 */
	touch: boolean;
	/**
	 * In a window as narrow as a phone: BPM and key in a column at the row's end, the menu opened by
	 * a long press (its button kept for screen readers), and the row's actions behind a left swipe.
	 */
	phone: boolean;
}

/**
 * Columns: the song (art and three lines), tags when there is room, then sync and actions. Play
 * sits on the artwork, or without artwork, at the end of the playing song's row.
 */
function rowColumns(l: Layout): string {
	return cn(
		"grid-cols-[minmax(0,1fr)_auto]",
		l.tags && "@3xl/list:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)_auto]",
	);
}

/** Inline link that opens a detail panel without touching row selection. */
function LinkButton({
	onClick,
	children,
	title,
}: {
	onClick: () => void;
	children: ReactNode;
	title: string;
}) {
	return (
		<button
			type="button"
			data-hint={title}
			className="max-w-full truncate text-left hover:text-foreground hover:underline"
			onClick={(e) => {
				e.stopPropagation();
				onClick();
			}}
		>
			{children}
		</button>
	);
}

function TagChips({
	track,
	onRemoveTag,
}: {
	track: Track;
	onRemoveTag: ((track: Track, tag: string) => void) | undefined;
}) {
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
		onRemoveTag && {
			label: "Remove from this song",
			icon: <X />,
			destructive: true,
			onSelect: () => onRemoveTag(track, tag),
		},
	];
	return (
		<div className="flex min-w-0 flex-wrap gap-1">
			{track.tags.map((tag) => (
				// A right-click on a tag is about the tag, not the song's own menu.
				// biome-ignore lint/a11y/noStaticElementInteractions: only keeps the song's menu shut
				<span key={tag} className="contents" onContextMenu={(e) => e.stopPropagation()}>
					<RowMenu
						label={tag}
						items={menuFor(tag)}
						render={<span />}
						className="group/tag inline-flex max-w-full items-center gap-1 rounded-md bg-muted px-1.5 py-0.5 text-muted-foreground text-xs"
					>
						<button
							type="button"
							className="truncate hover:text-foreground hover:underline"
							onClick={(e) => {
								e.stopPropagation();
								openTag(tag);
							}}
						>
							<TagName name={tag} label={tag} />
						</button>
						{onRemoveTag && (
							<button
								type="button"
								aria-label={`Remove tag ${tag}`}
								// Out of sight until the chip is pointed at or reached by keyboard: a list
								// of songs is not a list of delete buttons.
								className="opacity-0 transition-opacity hover:text-foreground focus-visible:opacity-100 group-hover/tag:opacity-100 pointer-coarse:opacity-100"
								onClick={(e) => {
									e.stopPropagation();
									onRemoveTag(track, tag);
								}}
								onDoubleClick={stop}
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

/** The line under a song's title: links to its artist and album, or their names for a finger. */
function ArtistAlbumLine({
	track,
	artist,
	album,
	touch,
}: {
	track: Track;
	artist: boolean;
	album: boolean;
	touch: boolean;
}) {
	const go = useDetailNav();
	if (!(artist || album)) {
		return null;
	}
	if (touch) {
		const names = [artist && track.artist, album && track.album].filter(Boolean);
		return <div className="mt-0.5 truncate text-muted-foreground text-xs">{names.join(" · ")}</div>;
	}
	return (
		<div className="mt-0.5 flex min-w-0 items-center gap-2 text-muted-foreground text-xs">
			{artist && <ArtistLinks artist={track.artist} icon />}
			{album && (
				<span className="flex min-w-0 shrink items-center gap-1">
					<Disc3 aria-hidden="true" className="size-3 shrink-0 opacity-60" />
					<LinkButton
						title={`Open ${track.album}`}
						onClick={() => go({ kind: "album", key: albumKey(track.artist, track.album) })}
					>
						{track.album}
					</LinkButton>
				</span>
			)}
		</div>
	);
}

/** A song's title as its row shows it: a field while it is renamed, a link to the song when the row can open it. */
function songTitle({
	track,
	open,
	renaming,
	onRename,
	onRenameEnd,
	touch,
}: {
	track: Track;
	open: (() => void) | undefined;
	renaming: boolean;
	onRename: (title: string) => void;
	onRenameEnd: () => void;
	touch: boolean;
}): ReactNode {
	let title: ReactNode = track.title;
	if (renaming) {
		title = (
			<InlineInput
				initial={track.title}
				label="Title"
				parse={(v) => (v.trim() === "" ? null : v.trim())}
				onCommit={(v) => {
					onRenameEnd();
					onRename(v);
				}}
				onCancel={onRenameEnd}
			/>
		);
	} else if (open && !touch) {
		title = (
			<button
				type="button"
				className="max-w-full truncate text-left hover:underline"
				{...{ [GROW_OPENER_ATTRIBUTE]: "" }}
				{...tourTarget("song-title")}
				onClick={(e) => {
					e.stopPropagation();
					open();
				}}
			>
				{track.title}
			</button>
		);
	}
	return title;
}

/**
 * The song in three lines: title; artist and album; length, BPM and key. BPM and key can be
 * edited in place when the list can save.
 */
function SongCell({
	track,
	isCurrent,
	isOpen,
	open,
	hideArt,
	hideArtist,
	hideAlbum,
	renaming,
	onRename,
	onRenameEnd,
	onEdit,
	touch,
	phone,
	overArt,
	place,
}: {
	track: Track;
	isCurrent: boolean;
	/** The song is the one the split shows. */
	isOpen: boolean;
	/** Opens the song; absent for songs that are not in the library. */
	open: (() => void) | undefined;
	hideArt?: boolean | undefined;
	hideArtist?: boolean | undefined;
	hideAlbum?: boolean | undefined;
	renaming: boolean;
	onRename: (title: string) => void;
	onRenameEnd: () => void;
	onEdit: Props["onEdit"];
	touch: boolean;
	/** BPM and key go to the row's end instead (`PhoneFigures`). */
	phone: boolean;
	/** Laid over the artwork. */
	overArt: ReactNode;
	/** Its place in the list's own order, as a side number before it. */
	place: number | undefined;
}) {
	const title = songTitle({ track, open, renaming, onRename, onRenameEnd, touch });
	return (
		<div className="flex min-w-0 items-center gap-3">
			{place !== undefined && <SideNumber index={place} className="w-6 shrink-0" />}
			{!hideArt && (
				<div className="relative size-12 shrink-0">
					<span className="block" {...{ [GROW_FROM_ATTRIBUTE]: "" }}>
						<AlbumArt trackId={track.id} className="size-12 rounded-md" />
					</span>
					{overArt}
				</div>
			)}
			<div className="min-w-0 flex-1 leading-tight">
				<TitleLine track={track} highlighted={isCurrent || isOpen}>
					{title}
				</TitleLine>
				<ArtistAlbumLine
					track={track}
					artist={!hideArtist && track.artist !== ""}
					album={!hideAlbum && track.album !== ""}
					touch={touch}
				/>
				<div
					className={cn(
						"mt-0.5 flex h-5 items-center gap-3 text-muted-foreground text-xs tabular-nums",
						phone && "hidden",
					)}
				>
					<span className="flex items-center gap-1">
						<Clock aria-hidden="true" className="size-3 opacity-60" />
						<span className={FIGURE}>
							{track.durationMs === null ? "–" : clock(track.durationMs / 1000)}
						</span>
					</span>
					<FieldCell track={track} field="bpm" onEdit={touch ? undefined : onEdit} />
					<FieldCell track={track} field="key" onEdit={touch ? undefined : onEdit} />
				</div>
			</div>
		</div>
	);
}

/** Over a song's cover, for a finger: a tick on a chosen song, moving bars on the playing one. */
function ArtMark({
	chosen,
	current,
	playing,
}: {
	chosen: boolean;
	current: boolean;
	playing: boolean;
}) {
	if (!(chosen || current)) {
		return null;
	}
	return (
		<span
			aria-hidden="true"
			className={cn(
				"absolute inset-0 grid place-items-center rounded-md text-white",
				chosen ? "fade-in-0 animate-in bg-primary/75 motion-pop" : "bg-black/50",
			)}
		>
			{chosen ? (
				<Check className="size-5" strokeWidth={3} />
			) : (
				<BeatLoader className={cn("h-4", !playing && "[&>i]:[animation-play-state:paused]")} />
			)}
		</span>
	);
}

const CAMELOT = Array.from({ length: 24 }, (_, i) => `${(i >> 1) + 1}${i % 2 === 0 ? "A" : "B"}`);

/** A typed key as its Camelot code, so "Am" and "8A" count as the same value. */
const parseKey = (raw: string): string | null => {
	if (raw.trim() === "") {
		return "";
	}
	const key = normalizeKey(raw);
	return key === null ? null : (camelot(key) ?? key);
};

/** A song's BPM or key as shown in its cell, and the hover text explaining it. */
function shown(track: Track, field: "bpm" | "key"): { value: string; hint: string } {
	const missing = track.analyzed ? "not detected" : "not analyzed yet";
	if (field === "bpm") {
		const value = track.bpm === null ? "" : formatBpm(track.bpm);
		return { value, hint: value === "" ? `BPM ${missing}` : `${value} BPM` };
	}
	if (track.key === null) {
		return { value: "", hint: `Key ${missing}` };
	}
	return { value: camelot(track.key) ?? track.key, hint: keyName(track.key) ?? track.key };
}

/**
 * What says which figure a cell holds: the BPM's icon, in the accent colour once set by hand
 * (re-analysis keeps such values). A key on its chip needs no icon, so it shows one only when set
 * by hand.
 */
function FieldIcon({ field, edited }: { field: "bpm" | "key"; edited: boolean }) {
	if (field === "key" && !edited) {
		return null;
	}
	const Icon = field === "bpm" ? Activity : KeyRound;
	return (
		<Icon
			aria-hidden="true"
			className={cn("size-3 shrink-0", edited ? "text-primary" : "opacity-60")}
		/>
	);
}

/**
 * Tempo and key as DJs read them: "128" in mono and the Camelot code on a key chip, with the full
 * key name and where the value came from on hover. Editable when the list can save.
 */
function FieldCell({
	track,
	field,
	onEdit,
}: {
	track: Track;
	field: "bpm" | "key";
	onEdit: Props["onEdit"];
}) {
	const { value, hint: base } = shown(track, field);
	const edited = track.edited[field];
	const hint = edited ? `${base}, set by you` : base;
	// The chip lets the pointer through, so the hover text is the cell's, not only the key's name.
	const chip =
		field === "key" && track.key !== null ? (
			<KeyChip musicalKey={track.key} className="pointer-events-none align-middle" />
		) : undefined;
	if (!onEdit) {
		return (
			<span
				data-hint={hint}
				className={cn("flex items-center gap-1", value === "" && "opacity-50")}
			>
				<FieldIcon field={field} edited={edited} />
				{chip ?? <span className={FIGURE}>{value || "–"}</span>}
			</span>
		);
	}
	const bpm = field === "bpm";
	return (
		<span className="flex min-w-0 items-center gap-0.5">
			<FieldIcon field={field} edited={edited} />
			<InlineEdit
				value={value}
				display={chip}
				hint={`${hint}. Click to edit`}
				label={bpm ? "BPM" : "Key"}
				inputMode={bpm ? "numeric" : "text"}
				parse={bpm ? parseBpm : parseKey}
				suggestions={bpm ? undefined : CAMELOT}
				onCommit={(v) => onEdit(track, field, v)}
				className={cn("mx-0 h-5 w-auto min-w-6 px-1 text-xs", bpm && FIGURE)}
			/>
		</span>
	);
}

interface RowProps extends Omit<Props, "tracks" | "selection" | "empty"> {
	selection: TrackSelection | undefined;
	track: Track;
	layout: Layout;
	/** Tracks a right-click acts on: the whole selection when the row is part of it. */
	menuTracks: readonly Track[];
	index: number;
	onPlay: () => void;
	/** Dimmed: dragged away to a playlist or tag, and not dropped yet. */
	carried: boolean;
	/** Songs are being chosen with a finger, so a tap chooses this one instead of playing it. */
	choosing: boolean;
	/** What a left swipe shows at the row's end, on a phone. */
	swipe: readonly SwipeAction[];
}

/** The library's song menu, or the list's own `rowMenu` in its place. */
function RowMenuFor({
	track,
	index,
	menuTracks,
	rowMenu,
	menuExtra,
	onPlay,
	onRename,
	noGoTo,
	children,
}: {
	track: Track;
	index: number;
	menuTracks: readonly Track[];
	rowMenu: RowProps["rowMenu"];
	menuExtra: RowProps["menuExtra"];
	onPlay: () => void;
	onRename: (() => void) | undefined;
	noGoTo: boolean;
	children: ReactNode;
}) {
	if (rowMenu) {
		return (
			<RowMenu label={track.title} items={rowMenu(track, index)}>
				{children}
			</RowMenu>
		);
	}
	return (
		<AddToPlaylistMenu
			tracks={menuTracks}
			label={menuTracks.length === 1 ? track.title : `${menuTracks.length} songs`}
			onRename={onRename}
			onPlay={menuTracks.length === 1 ? onPlay : undefined}
			extra={menuExtra?.(menuTracks)}
			noGoTo={noGoTo}
		>
			{children}
		</AddToPlaylistMenu>
	);
}

function PlayButton({
	track,
	isCurrent,
	onPlay,
	onArt = false,
}: {
	track: Track;
	isCurrent: boolean;
	onPlay: () => void;
	/**
	 * Laid over the song's artwork: hidden until the row is hovered or focused, and kept showing,
	 * on a darkened cover, for the song that is playing.
	 */
	onArt?: boolean;
}) {
	const player = usePlayer();
	const pausing = isCurrent && player.playing;
	const Icon = pausing ? Pause : Play;
	return (
		<button
			type="button"
			aria-label={pausing ? `Pause ${track.title}` : `Play ${track.title}`}
			className={
				onArt
					? cn(
							"absolute inset-0 grid place-items-center rounded-md bg-black/50 text-white outline-none transition-opacity focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-ring [&_svg]:fill-current",
							isCurrent
								? "text-primary"
								: "opacity-0 hover:bg-black/60 group-hover:opacity-100 group-focus-visible:opacity-100",
						)
					: cn(
							"flex size-8 items-center justify-center rounded-full text-muted-foreground hover:text-foreground",
							isCurrent
								? "text-primary"
								: "opacity-0 focus-visible:opacity-100 group-hover:opacity-100",
						)
			}
			onClick={(e) => {
				e.stopPropagation();
				if (isCurrent) {
					player.toggle();
				} else {
					onPlay();
				}
			}}
			onDoubleClick={stop}
		>
			<Icon className={onArt ? "size-5" : "size-4"} />
		</button>
	);
}

/** A song's title, and a mark when it is streamed. */
function TitleLine({
	track,
	highlighted,
	children,
}: {
	track: Track;
	highlighted: boolean;
	children: ReactNode;
}) {
	return (
		<div
			className={cn(
				"flex min-w-0 items-center gap-1.5 text-sm",
				highlighted && "font-medium text-primary",
			)}
		>
			<div className="min-w-0 truncate" data-hint={track.title}>
				{children}
			</div>
			<KeptMark track={track} />
		</div>
	);
}

/**
 * Marks the songs that stand apart by where they play from: where songs have files, those that
 * stream from the shared library's destination; where all of them stream, those kept here.
 */
function KeptMark({ track }: { track: Track }) {
	const { songs } = useDevice();
	if (songs === "streamed") {
		return isOnDevice(track, songs) ? (
			<span role="img" aria-label="Kept on this phone" className="shrink-0 text-success">
				<CircleArrowDown aria-hidden="true" className="size-3.5" />
			</span>
		) : null;
	}
	if (isOnDevice(track, songs)) {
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

/**
 * Inline rename of a song's title, from its key on the row or the right-click menu. The list runs
 * the other keys (`useListKeys`).
 */
function useRename(track: Track, onEdit: Props["onEdit"]) {
	const [active, setActive] = useState(false);
	const phone = usePhoneLayout();
	const start = () =>
		phone
			? askName({
					title: "Rename song",
					initial: track.title,
					parse: nonBlankName,
					onName: (title) => onEdit?.(track, "title", title),
				})
			: setActive(true);
	const onKeyDown = (e: KeyboardEvent) => {
		const asked = shortcutFor(e.nativeEvent, "list")?.id === "listRename";
		if (onEdit && asked && !typingKey(e.nativeEvent)) {
			e.preventDefault();
			start();
		}
	};
	return { active, start, end: () => setActive(false), onKeyDown };
}

/**
 * What a press on a song row does: select it and drag songs onto the sidebar, or while painting
 * (library songs only), give it the brush's tag (`paint-mode.ts`), lit until the stroke lands.
 */
function useRowPointer(
	track: Track,
	{
		rowMenu,
		isSelected,
		selection,
		menuTracks,
		onTap,
		onPlay,
	}: {
		rowMenu: RowProps["rowMenu"] | undefined;
		selection: RowProps["selection"] | undefined;
		menuTracks: RowProps["menuTracks"];
		isSelected: boolean;
		/** What a tap does, when the app is used with a finger. */
		onTap: (() => void) | undefined;
		onPlay: () => void;
	},
) {
	const painting = useBrush() !== null && !rowMenu;
	const inStroke = useInStroke(track.id);
	if (painting) {
		return {
			...paintHandlers(track.id, track.tags),
			onClick: undefined,
			// A press paints while painting, so two quick ones do not also play the song.
			onDoubleClick: undefined,
			className: cn("cursor-crosshair", inStroke && "bg-primary/15"),
		};
	}
	return {
		onClick: onTap ?? ((e: MouseEvent) => selection?.click(track.id, e)),
		// The whole selection goes when the row is in it, else the row alone, selected as it is
		// picked up. Songs elsewhere (a drive) do not drag.
		onPointerDown: rowMenu
			? undefined
			: (e: ReactPointerEvent<HTMLDivElement>) =>
					startDrag(e, {
						origin: e.currentTarget,
						payload: () => {
							if (!isSelected) {
								selection?.click(track.id, PLAIN_CLICK);
							}
							return songsDrag(isSelected ? menuTracks : [track]);
						},
					}),
		onPointerEnter: undefined,
		onDoubleClick: onTap ? undefined : onPlay,
		className: undefined,
	};
}

/** A row's end: how far the song is synced and its buttons, or for a finger its menu's button. */
/** A song's BPM over its key, at the row's end on a phone. */
function PhoneFigures({ track }: { track: Track }) {
	return (
		<div className="flex flex-col items-end gap-1 text-xs">
			<span className={cn(FIGURE, track.bpm === null && "text-muted-foreground")}>
				{track.bpm === null ? "–" : formatBpm(track.bpm)}
			</span>
			{track.key !== null && <KeyChip musicalKey={track.key} />}
		</div>
	);
}

function RowEnd({
	track,
	index,
	targetCount,
	touch,
	phone,
	rowMenu,
	children,
}: Pick<RowProps, "track" | "index" | "targetCount"> & {
	touch: boolean;
	phone: boolean;
	rowMenu: RowProps["rowMenu"] | undefined;
	children: ReactNode;
}) {
	if (touch) {
		const empty = rowMenu !== undefined && rowMenu(track, index).length === 0;
		const more = empty ? null : (
			<MoreButton
				label={`More for ${track.title}`}
				className="-mr-2 size-11 text-muted-foreground"
			/>
		);
		return phone ? (
			<div className="flex items-center">
				<PhoneFigures track={track} />
				{/* A long press opens the menu; the button stays for screen readers and keys. */}
				<span className="sr-only">{more}</span>
			</div>
		) : (
			more
		);
	}
	return (
		<div className="flex items-center gap-2">
			<SyncBadge state={syncState([track], targetCount)} />
			{children}
		</div>
	);
}

/**
 * What a tap on a row does: choose the song while some are chosen, else play it, or open the
 * player when it is the one playing. Nothing without a finger, as a click chooses the row.
 */
function useRowTap(
	track: Track,
	{
		touch,
		choosing,
		selection,
		onPlay,
	}: { touch: boolean } & Pick<RowProps, "choosing" | "selection" | "onPlay">,
): (() => void) | undefined {
	const { current } = usePlayer();
	if (!touch) {
		return undefined;
	}
	if (selection !== undefined && choosing) {
		return () => selection.toggle(track.id);
	}
	return current?.id === track.id ? () => setPhonePlayer({ open: true }) : onPlay;
}

/**
 * Like a highlighted line in a code listing: chosen rows take a cue tint, and the playing song a
 * cue rule down its left edge. A finger has no hover, so on a phone the row darkens under it.
 */
function rowLook({
	isSelected,
	isCurrent,
	phone,
}: {
	isSelected: boolean;
	isCurrent: boolean;
	phone: boolean;
}): string {
	return cn(
		isSelected ? ROW_CHOSEN : ROW_HOVER,
		phone && !isSelected && "active:bg-muted/50",
		(isCurrent || isSelected) && ROW_RULE,
	);
}

function TrackRow({
	track,
	targetCount,
	selection,
	onRemoveTag,
	onEdit,
	renderAction,
	hideArt,
	hideArtist,
	hideAlbum,
	layout,
	menuTracks,
	menuExtra,
	rowMenu,
	index,
	onPlay,
	carried,
	placeOf,
	choosing,
	swipe,
}: RowProps) {
	const player = usePlayer();
	const go = useDetailNav();
	const order = useContext(TrackOrderContext);
	const splitView = useDetail().view;
	const isOpen = splitView?.kind === "song" && splitView.trackId === track.id;
	const isCurrent = player.current?.id === track.id;
	const isSelected = selection?.selected.has(track.id) ?? false;
	const canRename = onEdit !== undefined;
	const rename = useRename(track, onEdit);
	const { touch, phone } = layout;
	const onTap = useRowTap(track, { touch, choosing, selection, onPlay });
	const openSong = () => go({ kind: "song", trackId: track.id, list: order ?? undefined });
	const pointer = useRowPointer(track, {
		rowMenu,
		isSelected,
		selection,
		menuTracks,
		onTap,
		onPlay,
	});
	return (
		<RowMenuFor
			track={track}
			index={index}
			menuTracks={menuTracks}
			rowMenu={rowMenu}
			menuExtra={menuExtra}
			onPlay={onPlay}
			onRename={canRename && menuTracks.length === 1 ? rename.start : undefined}
			noGoTo={hideArt ?? false}
		>
			<SwipeActions actions={swipe} locked={choosing}>
				<div
					role="option"
					aria-selected={isSelected}
					tabIndex={0}
					data-carried={carried}
					{...tourTarget("song-row")}
					{...{ [GROW_CELL_ATTRIBUTE]: "", [GROW_OPENER_ATTRIBUTE]: "" }}
					className={cn(
						PAGE_SIDES,
						"group grid min-h-16 cursor-default items-center gap-3 py-1.5 text-sm outline-none transition-[color,background-color,opacity] duration-150 focus-visible:ring-1 focus-visible:ring-ring/70 focus-visible:ring-inset",
						rowColumns(layout),
						// Rows out of view skip layout and paint, so a long list opens and scrolls without
						// drawing hundreds of rows nobody sees. Sized like a drawn row (padding aside), so a
						// row coming into view keeps its height: two lines on a phone, three elsewhere.
						"[content-visibility:auto]",
						phone ? "[contain-intrinsic-size:auto_3.25rem]" : "[contain-intrinsic-size:auto_4rem]",
						rowLook({ isSelected, isCurrent, phone }),
						pointer.className,
					)}
					onClick={pointer.onClick}
					onPointerDown={pointer.onPointerDown}
					onPointerEnter={pointer.onPointerEnter}
					onDoubleClick={pointer.onDoubleClick}
					onKeyDown={rename.onKeyDown}
				>
					<SongCell
						track={track}
						isCurrent={isCurrent}
						isOpen={isOpen}
						open={rowMenu ? undefined : openSong}
						hideArt={hideArt}
						hideArtist={hideArtist}
						hideAlbum={hideAlbum}
						renaming={rename.active}
						onRename={(title) => onEdit?.(track, "title", title)}
						onRenameEnd={rename.end}
						onEdit={onEdit}
						touch={touch}
						phone={phone}
						overArt={
							touch ? (
								<ArtMark chosen={isSelected} current={isCurrent} playing={player.playing} />
							) : (
								<PlayButton track={track} isCurrent={isCurrent} onPlay={onPlay} onArt />
							)
						}
						place={placeOf?.(track)}
					/>
					{layout.tags && (
						<div className="hidden min-w-0 @3xl/list:block">
							<TagChips track={track} onRemoveTag={onRemoveTag} />
						</div>
					)}
					<RowEnd
						track={track}
						index={index}
						targetCount={targetCount}
						touch={touch}
						phone={phone}
						rowMenu={rowMenu}
					>
						{hideArt && isCurrent && (
							<PlayButton track={track} isCurrent={isCurrent} onPlay={onPlay} />
						)}
						{renderAction?.(track, index)}
					</RowEnd>
				</div>
			</SwipeActions>
		</RowMenuFor>
	);
}

/**
 * What a left swipe on a song's row shows on a phone: Play next, and the list's own way to take
 * the song out of it (a playlist's Remove) when it has one.
 */
function swipeActions(
	track: Track,
	index: number,
	{
		playNext,
		rowMenu,
		menuExtra,
	}: {
		playNext: (tracks: readonly Track[]) => void;
		rowMenu: Props["rowMenu"] | undefined;
		menuExtra: Props["menuExtra"] | undefined;
	},
): SwipeAction[] {
	const own = rowMenu ? rowMenu(track, index) : (menuExtra?.([track]) ?? []);
	const remove = own.find(
		(e): e is MenuAction =>
			typeof e === "object" && e !== null && !("items" in e) && e.destructive === true,
	);
	const actions: SwipeAction[] = [];
	if (!rowMenu) {
		actions.push({
			label: "Play next",
			icon: <ListStart />,
			tone: "primary",
			onSelect: () => playNext([track]),
		});
	}
	if (remove) {
		actions.push({
			label: remove.label,
			short: remove.label.split(" ")[0],
			icon: remove.icon,
			tone: "destructive",
			onSelect: remove.onSelect,
		});
	}
	return actions;
}

/** Puts the chosen songs in the playlist they were chosen for. */
function AddChosen({
	songs,
	into,
	onAdded,
}: {
	songs: readonly Track[];
	into: PlaylistName;
	onAdded: () => void;
}) {
	const { add } = useAddToPlaylist(songs);
	return (
		<Button
			className="h-11"
			aria-label={`Add to ${into}`}
			onClick={() => {
				add(into, false);
				onAdded();
			}}
		>
			Add
		</Button>
	);
}

/** What can be done to the songs chosen with a finger, at the foot of the list while there are any. */
function SelectionBar({
	songs,
	selection,
	menuExtra,
	inPanel,
	into,
}: {
	inPanel: boolean;
	/** The playlist the songs are for, when one asked for them. */
	into: PlaylistName | null;
	songs: readonly Track[];
	selection: TrackSelection;
	menuExtra: Props["menuExtra"];
}) {
	const phone = usePhoneLayout();
	const nav = usePhoneNav();
	const label = `${songs.length} ${songs.length === 1 ? "song" : "songs"}`;
	const finish = () => {
		selection.clear();
		stopChoosing();
		if (into) {
			// Back to the playlist that asked.
			nav?.openTab("playlists");
		}
	};
	const parts = (
		<>
			<span className="min-w-0 flex-1 truncate font-medium tabular-nums">
				{songs.length > 0 ? label : into ? `Tap songs for “${into}”` : "Tap the songs you want"}
			</span>
			<Button variant="ghost" className="h-11" onClick={selection.selectAll}>
				All
			</Button>
			{songs.length > 0 && !into && (
				<AddToPlaylistMenu tracks={songs} label={label} extra={menuExtra?.(songs)} onDone={finish}>
					<MoreButton label={`More for ${label}`} />
				</AddToPlaylistMenu>
			)}
			<Button variant="ghost" className="h-11 text-primary" onClick={finish}>
				{into ? "Cancel" : "Done"}
			</Button>
			{songs.length > 0 && into && <AddChosen songs={songs} into={into} onAdded={finish} />}
		</>
	);
	return phone ? (
		<FloatingBar inPanel={inPanel}>{parts}</FloatingBar>
	) : (
		<div className="card-surface sticky bottom-2 z-20 mt-2 flex items-center gap-1 p-1 pl-4 text-sm">
			{parts}
		</div>
	);
}

export function TrackList({ tracks, selection, empty, rowKey, ...rest }: Props) {
	const player = usePlayer();
	const queueing = useQueueing();
	const inPanel = useContext(PanelScopeContext);
	const touch = useTouch();
	const phone = usePhoneLayout() && touch;
	const carried = carriedSongIds(useCarried());
	const pageChoosing = useChoosingSongs();
	const choosing =
		touch &&
		selection !== undefined &&
		((pageChoosing !== null && !inPanel) || selection.selected.size > 0);
	// Choosing is over once its page is left.
	useEffect(() => (inPanel ? undefined : stopChoosing), [inPanel]);
	// Rows are added a page at a time as the list scrolls; play and select still use every track.
	const page = useProgressive(tracks, (t) => t.id);
	const keys = useListKeys({
		tracks,
		selection,
		shownCount: page.shown.length,
		more: page.more,
		loadMore: page.loadMore,
		showUpTo: page.showUpTo,
		canOpen: rest.rowMenu === undefined,
	});
	// Sorting, filtering and removing songs slide the rows on screen into their new places.
	const moveRows = useListMotion();
	const { listRef } = keys;
	const listboxRef = useCallback(
		(list: HTMLDivElement | null) => {
			listRef.current = list;
			return moveRows(list);
		},
		[listRef, moveRows],
	);
	if (tracks.length === 0) {
		return empty ?? <EmptyState title="No songs" />;
	}
	// The side panel is too narrow for tag chips; the right-click menu still manages tags.
	const layout: Layout = { tags: !inPanel, touch, phone };
	const menuTracksFor = (track: Track): readonly Track[] =>
		selection?.selected.has(track.id) && selection.selected.size > 1
			? tracks.filter((t) => selection.selected.has(t.id))
			: [track];
	// With a finger, songs are first chosen from a song's menu; then a tap adds or takes away one.
	const { menuExtra } = rest;
	const selectEntry = (songs: readonly Track[]): readonly MenuEntry[] => [
		...(menuExtra?.(songs) ?? []),
		"separator",
		touch &&
			selection !== undefined &&
			!choosing && {
				label: "Select songs",
				icon: <ListChecks />,
				onSelect: () => songs[0] && selection.toggle(songs[0].id),
			},
	];
	return (
		<TrackOrderContext.Provider value={tracks.map((t) => t.id)}>
			<div className="@container/list select-none">
				{/* Rows to the edges of the well it is in, on a page and in the side panel alike. */}
				<div
					ref={listboxRef}
					role="listbox"
					aria-multiselectable
					aria-label="Songs"
					tabIndex={-1}
					className={cn("outline-none", ROWS)}
					onKeyDown={keys.onKeyDown}
					{...{ [KEY_LIST_ATTRIBUTE]: "" }}
				>
					{page.shown.map((track, i) => (
						<TrackRow
							key={rowKey ? rowKey(track, i) : track.id}
							track={track}
							index={i}
							selection={selection}
							{...rest}
							menuExtra={selectEntry}
							layout={layout}
							menuTracks={menuTracksFor(track)}
							onPlay={() => player.play(tracks, i)}
							carried={carried.has(track.id)}
							choosing={choosing}
							swipe={
								phone
									? swipeActions(track, i, {
											playNext: queueing.playNext,
											rowMenu: rest.rowMenu,
											menuExtra,
										})
									: []
							}
						/>
					))}
				</div>
				<LoadMore more={page.more} onMore={page.loadMore} />
				{choosing && (
					<SelectionBar
						inPanel={inPanel}
						into={inPanel ? null : (pageChoosing?.into ?? null)}
						songs={tracks.filter((t) => selection.selected.has(t.id))}
						selection={selection}
						menuExtra={menuExtra}
					/>
				)}
			</div>
		</TrackOrderContext.Provider>
	);
}
