import { useIsMutating, useQueryClient } from "@tanstack/react-query";
import {
	AudioWaveform,
	CloudDownload,
	CloudUpload,
	Copy,
	Disc3,
	FolderOpen,
	Grid3x3,
	Headphones,
	ListEnd,
	ListStart,
	Music,
	PencilLine,
	Play,
	TextCursorInput,
	Undo2,
	UserRound,
} from "lucide-react";
import type { MenuAction, MenuEntry } from "#/components/menu.tsx";
import { type DetailView, useDetailNav } from "#/context/detail-context.ts";
import { usePlayer } from "#/context/player-context.ts";
import { useUndo } from "#/context/undo-context.ts";
import { albumKey } from "#/lib/albums.ts";
import { fsReveal, type Track } from "#/lib/api.ts";
import { confirmDiscardEdits, confirmStreamOnly } from "#/lib/confirm.ts";
import { detailViewKey } from "#/lib/detail-views.ts";
import { loadForEditing } from "#/lib/load-for-editing.ts";
import { listNames } from "#/lib/names.ts";
import { isOnDevice } from "#/lib/on-device.ts";
import { FILE_MANAGER } from "#/lib/platform.ts";
import {
	ANALYSIS_KEY,
	useAnalyze,
	useDevice,
	useKeepSongs,
	useLibraryHome,
	useRedetect,
	useStreamOnly,
} from "#/lib/queries.ts";
import { tagTargetFor } from "#/lib/tag-target.ts";
import { startTagging } from "#/lib/tagging-session.ts";
import { usePhoneLayout } from "#/lib/use-phone-layout.ts";
import { useQueueing } from "#/lib/use-queueing.ts";
import { useShortcutLabel } from "#/lib/use-shortcuts.ts";

/** What the song menu and the phone's song sheet offer, and for which songs. */
export interface TrackMenu {
	/** Tracks the menu acts on; read when a menu item is chosen. */
	tracks: readonly Track[];
	/** Menu heading, e.g. "3 songs" or the album name. */
	label: string;
	/** Replaces the default "Play" (which plays `tracks` from the first). */
	onPlay?: (() => void) | undefined;
	/** Offers "Rename" (one song, renamed in place in the list). */
	onRename?: (() => void) | undefined;
	/** Items for where the menu is, e.g. "Remove from playlist", shown last. */
	extra?: readonly MenuEntry[] | undefined;
	/** Hide "Go to album" / "Go to artist", e.g. on the album's own panel. */
	noGoTo?: boolean;
	/** The details the menu is opened on, which it does not offer to open again. */
	page?: DetailView | null;
	/** Something was done with the songs, so they need not stay chosen. */
	onDone?: (() => void) | undefined;
	/** The list the songs were picked from, for Open song and Tag while listening. */
	order: readonly number[] | null;
}

/** The details the songs lead to: the editor of their metadata, which is a song's own page, and the
 * one album and the one artist they share. Null for what they do not have. */
function detailsOf(tracks: readonly Track[], order: readonly number[] | null) {
	const views: Record<"metadata" | "album" | "artist", DetailView | null> = {
		metadata: null,
		album: null,
		artist: null,
	};
	const [first] = tracks;
	const target = tagTargetFor(tracks);
	if (!(first && target)) {
		return views;
	}
	const { album, artist } = first;
	views.metadata =
		tracks.length === 1
			? { kind: "song", trackId: first.id, list: order ?? undefined }
			: { kind: "edit", target };
	if (artist !== "" && tracks.every((t) => t.artist === artist)) {
		views.artist = { kind: "artist", name: artist };
	}
	if (album !== "" && tracks.every((t) => t.album === album && t.artist === artist)) {
		views.album = { kind: "album", key: albumKey(artist, album) };
	}
	return views;
}

/** Rows that open details, unless they are those of `page`, which the menu is opened on. */
function useOpens(page: DetailView | null) {
	const go = useDetailNav();
	return (view: DetailView | null, row: Pick<MenuAction, "label" | "icon" | "shortcut">) =>
		view !== null &&
		(page === null || detailViewKey(view) !== detailViewKey(page)) && {
			...row,
			onSelect: () => go(view),
		};
}

/** Says what a menu's row did, where nothing on screen shows it. */
type Say = (text: string) => void;

/** For one song: find its file (a streamed song has none here), and copy its name to paste
 * elsewhere (a set list, a search). */
function fileEntries(song: Track, say: Say): MenuEntry[] {
	return [
		song.fileState === "here" && {
			label: `Show in ${FILE_MANAGER}`,
			icon: <FolderOpen />,
			onSelect: () => void fsReveal(song.path),
		},
		{
			label: "Copy artist and title",
			icon: <Copy />,
			onSelect: () =>
				void navigator.clipboard
					.writeText(song.artist === "" ? song.title : `${listNames(song.artist)} - ${song.title}`)
					.then(() => say("Copied artist and title")),
		},
	];
}

/** Keep streamed songs on this device, or stream kept ones only, while the shared library is on
 * a destination. */
function useKeepEntries(tracks: readonly Track[], say: Say): MenuEntry[] {
	const { songs } = useDevice();
	const home = useLibraryHome().data;
	const keep = useKeepSongs();
	const streamOnly = useStreamOnly();
	if (home?.kind !== "target") {
		return [];
	}
	const streamed = tracks.filter((t) => !isOnDevice(t, songs)).map((t) => t.id);
	const kept = tracks.filter((t) => isOnDevice(t, songs)).map((t) => t.id);
	const some = (n: number) => (n === tracks.length ? "" : ` ${n.toLocaleString()}`);
	return [
		streamed.length > 0 && {
			label: `Keep${some(streamed.length)} on this device`,
			icon: <CloudDownload />,
			tour: "song-keep",
			onSelect: () => {
				keep.mutate(streamed);
				say(
					streamed.length === 1
						? "Keeping it on this phone"
						: `Keeping ${streamed.length.toLocaleString()} songs on this phone`,
				);
			},
		},
		kept.length > 0 && {
			label: `Stream${some(kept.length)} only`,
			icon: <CloudUpload />,
			onSelect: () =>
				confirmStreamOnly(kept.length, songs).then((yes) => {
					if (yes) {
						streamOnly.mutate(kept);
					}
					return yes;
				}),
		},
	];
}

/**
 * The songs "Tag while listening" goes through: several songs as they are, one song with the rest
 * of its list after it. Only library songs take tags; empty when there are none.
 */
function songsToTag(
	tracks: readonly Track[],
	order: readonly number[] | null,
	library: readonly Track[],
): readonly Track[] {
	const byId = new Map(library.map((t) => [t.id, t]));
	const [only] = tracks;
	const from = only && tracks.length === 1 && order ? order.indexOf(only.id) : -1;
	const ids = from >= 0 && order ? order.slice(from) : tracks.map((t) => t.id);
	return ids.flatMap((id) => byId.get(id) ?? []);
}

/** "Tag while listening", when any of the songs can take tags. */
function tagWhileListening(
	tracks: readonly Track[],
	order: readonly number[] | null,
	library: readonly Track[] | undefined,
	play: (queue: readonly Track[], index: number) => void,
): MenuEntry {
	const toTag = songsToTag(tracks, order, library ?? []);
	return (
		toTag.length > 0 && {
			label: "Tag while listening",
			icon: <Headphones />,
			tour: "tag-listen-item",
			onSelect: () => startTagging(play, toTag),
		}
	);
}

/** `entries` with `onDone` told after each that goes ahead. */
function thenDone(entries: readonly MenuEntry[], onDone: (() => void) | undefined): MenuEntry[] {
	if (!onDone) {
		return [...entries];
	}
	return entries.map((entry) => {
		if (!entry || entry === "separator") {
			return entry;
		}
		if ("items" in entry) {
			return { ...entry, items: thenDone(entry.items, onDone) };
		}
		return {
			...entry,
			onSelect: () => {
				void Promise.resolve(entry.onSelect()).then((done) => done !== false && onDone());
			},
		};
	});
}

/**
 * The song menu's rows: what plays them (`play`) and the rest (`edits`), around the playlist and
 * tag rows that each place draws its own way.
 */
export function useTrackMenuEntries({
	tracks,
	onPlay,
	onRename,
	extra,
	noGoTo = false,
	page = null,
	order,
	onDone,
}: TrackMenu): { play: MenuEntry[]; edits: MenuEntry[] } {
	const opens = useOpens(page);
	const phone = usePhoneLayout();
	const player = usePlayer();
	const queueing = useQueueing();
	const { note } = useUndo();
	// A computer's status bar shows the job, and its menus close over what they changed.
	const say: Say = (text) => phone && note(text);
	const queryClient = useQueryClient();
	const keyOf = (shortcut: string | null) => (shortcut === null ? {} : { shortcut });
	const playNextKey = keyOf(useShortcutLabel("listPlayNext"));
	const queueKey = keyOf(useShortcutLabel("listQueue"));
	const editKey = keyOf(useShortcutLabel("listEdit"));
	const analyze = useAnalyze();
	const redetect = useRedetect();
	const edited = tracks.filter((t) => t.edited.bpm || t.edited.key || t.edited.grid);
	const analyzing = useIsMutating({ mutationKey: ANALYSIS_KEY }) > 0;
	const details = detailsOf(tracks, order);
	const song = tracks.length === 1 ? tracks[0] : undefined;
	const keepEntries = useKeepEntries(tracks, say);
	const tagEntry = tagWhileListening(
		tracks,
		order,
		queryClient.getQueryData<readonly Track[]>(["tracks"]),
		player.play,
	);
	const play: MenuEntry[] = [
		{
			label: "Play",
			icon: <Play />,
			disabled: tracks.length === 0,
			onSelect: onPlay ?? (() => player.play(tracks, 0)),
		},
		{
			label: "Play next",
			icon: <ListStart />,
			disabled: tracks.length === 0,
			...playNextKey,
			onSelect: () => queueing.playNext(tracks),
		},
		{
			label: "Add to queue",
			icon: <ListEnd />,
			disabled: tracks.length === 0,
			...queueKey,
			onSelect: () => queueing.addToQueue(tracks),
		},
		tagEntry,
	];
	const edits: MenuEntry[] = [
		onRename && {
			label: "Rename",
			icon: <PencilLine />,
			shortcut: "F2",
			onSelect: onRename,
		},
		// On a phone "Edit metadata…" names the same page.
		!phone && song && opens(details.metadata, { label: "Open song", icon: <Music /> }),
		opens(details.metadata, {
			label: "Edit metadata…",
			icon: <TextCursorInput />,
			...editKey,
		}),
		song && {
			label: "Edit grid & cues…",
			icon: <Grid3x3 />,
			tour: "edit-grid-item",
			onSelect: () => {
				const all = queryClient.getQueryData<readonly Track[]>(["tracks"]) ?? [song];
				loadForEditing(player, song, order ?? undefined, all);
			},
		},
		{
			label: "Analyze BPM & key",
			icon: <AudioWaveform />,
			disabled: analyzing,
			onSelect: () => {
				analyze.mutate(tracks.map((t) => t.id));
				say(song ? "Analyzing this song" : `Analyzing ${tracks.length.toLocaleString()} songs`);
			},
		},
		edited.length > 0 && {
			label: "Discard my BPM, key & grid edits…",
			icon: <Undo2 />,
			destructive: true,
			disabled: analyzing,
			onSelect: () =>
				confirmDiscardEdits(edited.length).then((yes) => {
					if (yes) {
						redetect.mutate(edited.map((t) => t.id));
					}
					return yes;
				}),
		},
		"separator",
		!noGoTo && opens(details.album, { label: "Go to album", icon: <Disc3 /> }),
		!noGoTo && opens(details.artist, { label: "Go to artist", icon: <UserRound /> }),
		"separator",
		...keepEntries,
		"separator",
		...(song ? fileEntries(song, say) : []),
		"separator",
		...(extra ?? []),
	];
	return { play: thenDone(play, onDone), edits: thenDone(edits, onDone) };
}
