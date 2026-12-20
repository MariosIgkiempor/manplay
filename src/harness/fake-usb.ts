import type {
	ExportList,
	ExportSelection,
	LibraryOrigin,
	PlaylistChange,
	SongRef,
	Track,
	UsbDiff,
	UsbDrive,
	UsbEdit,
	UsbExportReport,
	UsbFormats,
	UsbLibrary,
	UsbOutputs,
	UsbPlaylist,
} from "#/lib/api.ts";
import { LIBRARY_ROOT } from "./fake-library.ts";
import { editUsbPlaylists, relOf, USB_DRIVES } from "./fake-places.ts";

/**
 * The made-up USB drive: what is on it, what an export would change there, and the export itself,
 * worked out from the choice the way `usb_export.rs` does, so the Export tab can be driven.
 */

/** What is on the drive. Its songs are the library's, by id. */
export interface FakeStick {
	playlists: UsbPlaylist[];
	trackIds: ReadonlySet<number>;
	/** The formats of the last export; null on a drive with no library yet. */
	outputs: UsbOutputs | null;
	freeBytes: number;
}

/** A playlist, tag or smart playlist an export can take, under its name on the drive. */
export interface FakeExportList {
	origin: LibraryOrigin;
	name: string;
	trackIds: readonly number[];
}

/** Room an export keeps free for the databases, as `usb_export::HEADROOM`. */
const HEADROOM = 16 * 1024 * 1024;

const stickDrive = (): UsbDrive => {
	const [drive] = USB_DRIVES;
	if (drive === undefined) {
		throw new Error("harness: no made-up drive");
	}
	return drive;
};

export const EMPTY_STICK: FakeStick = {
	playlists: [],
	trackIds: new Set(),
	outputs: null,
	freeBytes: stickDrive().freeBytes,
};

/**
 * A drive exported to before the library moved on: one chosen playlist there has changed since,
 * the others are up to date, and some playlists and songs are only on the drive.
 */
export function usedStick(
	tracks: readonly Track[],
	lists: readonly FakeExportList[],
	outputs: UsbOutputs,
): FakeStick {
	const songsOf = (name: string) => [
		...(lists.find((wanted) => wanted.name === name)?.trackIds ?? []),
	];
	const ids = tracks.map((track) => track.id);
	const warmUp = songsOf("Friday Warm-up");
	const list = (id: number, parentId: number, name: string, trackIds: number[]): UsbPlaylist => ({
		id,
		parentId,
		name,
		isFolder: false,
		sortOrder: id,
		trackIds,
	});
	const playlists: UsbPlaylist[] = [
		{ ...list(1, 0, "Residency", []), isFolder: true },
		list(2, 1, "Opening Night", ids.slice(6, 18)),
		list(3, 0, "Friday Warm-up", [...warmUp.slice(0, -2), ...ids.slice(6, 7)]),
		list(4, 0, "02 Peak Time", songsOf("02 Peak Time")),
		list(5, 0, "Sets › Friday", songsOf("Sets › Friday")),
		list(6, 0, "Boat Party", ids.slice(26, 35)),
	];
	return {
		playlists,
		trackIds: new Set([...playlists.flatMap((p) => p.trackIds), ...ids.slice(1, 4)]),
		outputs,
		freeBytes: stickDrive().freeBytes,
	};
}

export function driveWith(stick: FakeStick): UsbDrive {
	const formats = stick.outputs?.rekordbox ? stick.outputs.rekordboxFormats : null;
	return {
		...stickDrive(),
		freeBytes: stick.freeBytes,
		hasLibrary: stick.outputs !== null,
		hasOneLibrary: formats?.oneLibrary ?? false,
	};
}

const field = (track: Track, name: string) => track.fields[name] ?? "";

const pathOnDrive = (track: Track) => `/Contents/${track.path.slice(LIBRARY_ROOT.length + 1)}`;

export function libraryOn(stick: FakeStick, tracks: readonly Track[]): UsbLibrary {
	return {
		tracks: tracks
			.filter((track) => stick.trackIds.has(track.id))
			.map((track) => ({
				id: track.id,
				title: track.title,
				artist: track.artist,
				album: track.album,
				genre: field(track, "genre"),
				key: track.key ?? "",
				comment: "",
				path: pathOnDrive(track),
				analyzePath: `/PIONEER/USBANLZ/P${String(track.id).padStart(3, "0")}/ANLZ0000.DAT`,
				dateAdded: "2026-10-30",
				durationSecs: Math.round((track.durationMs ?? 0) / 1000),
				tempo: Math.round((track.bpm ?? 0) * 100),
				bitrate: track.bitrate ?? 320,
				sampleRate: track.sampleRate ?? 44_100,
				fileSize: track.size,
				year: Number(field(track, "year")),
				trackNumber: 1,
				fileType: 1,
				artworkId: 0,
			})),
		playlists: stick.playlists,
		artwork: [],
	};
}

export function formatsOn({ outputs, playlists, trackIds }: FakeStick): UsbFormats {
	const summary = {
		tracks: trackIds.size,
		playlists: playlists.filter((p) => !p.isFolder).length,
	};
	const when = (on: boolean | undefined) => (on ? summary : null);
	const rekordbox = outputs?.rekordbox ? outputs.rekordboxFormats : undefined;
	return {
		deviceLibrary: when(rekordbox?.deviceLibrary),
		oneLibrary: when(rekordbox?.oneLibrary),
		serato: when(outputs?.serato),
		virtualDj: when(outputs?.virtualDj),
		gemini: when(outputs?.gemini),
		playlistFolders: when(outputs?.playlistFolders),
		deviceLibraryError: null,
		oneLibraryError: null,
		seratoError: null,
		virtualDjError: null,
		geminiError: null,
	};
}

export function editStick(stick: FakeStick, edit: UsbEdit) {
	const edited = editUsbPlaylists(stick.playlists, edit);
	return { stick: { ...stick, playlists: edited.playlists }, created: edited.created };
}

// ---- what can be exported --------------------------------------------------------

const sizeOf = (tracks: ReadonlyMap<number, Track>, ids: Iterable<number>) =>
	[...ids].reduce((sum, id) => sum + (tracks.get(id)?.size ?? 0), 0);

const byId = (tracks: readonly Track[]) => new Map(tracks.map((track) => [track.id, track]));

export function sizesOf(lists: readonly FakeExportList[], tracks: readonly Track[]): ExportList[] {
	const songs = byId(tracks);
	return lists
		.filter((list) => list.trackIds.length > 0)
		.map(({ origin, name, trackIds }) => ({
			origin,
			name,
			songs: trackIds.length,
			bytes: sizeOf(songs, trackIds),
		}));
}

export const songRefOf = (track: Track): SongRef => ({
	title: track.title,
	artist: track.artist,
	album: track.album,
	bpm: track.bpm,
	key: track.key,
	durationSecs: Math.round((track.durationMs ?? 0) / 1000),
	trackId: track.id,
	file: null,
});

// ---- an export -------------------------------------------------------------------

const isPlayedByGemini = (track: Track) => /\.(mp3|wav)$/i.test(track.path);

/** The drive's playlist an exported one of this name is written into. */
const onTop = (stick: FakeStick, name: string) =>
	stick.playlists.find((p) => p.parentId === 0 && !p.isFolder && p.name === name);

function foldersOf(playlists: readonly UsbPlaylist[], { parentId }: UsbPlaylist): string[] {
	const parent = playlists.find((p) => p.id === parentId);
	return parent === undefined ? [] : [...foldersOf(playlists, parent), parent.name];
}

function changeOf(before: UsbPlaylist | undefined, list: FakeExportList) {
	if (before === undefined) {
		return "added";
	}
	return before.trackIds.join() === list.trackIds.join() ? "unchanged" : "updated";
}

/** The libraries on the drive the export does not write, so they go. */
function formatRemovals(stick: FakeStick, usbOutputs: UsbOutputs): UsbDiff["formatRemovals"] {
	const had = stick.outputs?.rekordbox ? stick.outputs.rekordboxFormats : null;
	const writes = usbOutputs.rekordbox ? usbOutputs.rekordboxFormats : null;
	return {
		deviceLibrary: Boolean(had?.deviceLibrary) && !writes?.deviceLibrary,
		oneLibrary: Boolean(had?.oneLibrary) && !writes?.oneLibrary,
		playlistFolders: Boolean(stick.outputs?.playlistFolders) && !usbOutputs.playlistFolders,
	};
}

/** What exporting `chosen` would change on the drive. */
export function usbDiffOf(
	stick: FakeStick,
	chosen: readonly FakeExportList[],
	{ usbMode, usbOutputs }: ExportSelection,
	tracks: readonly Track[],
): UsbDiff {
	const songs = byId(tracks);
	const refs = (ids: readonly number[]) =>
		ids.flatMap((id) => {
			const track = songs.get(id);
			return track === undefined ? [] : [songRefOf(track)];
		});
	const chosenIds = new Set(chosen.flatMap((list) => list.trackIds));
	const copied = [...chosenIds].filter((id) => !stick.trackIds.has(id));
	const isCopied = new Set(copied);
	const lastNamed = new Map(chosen.map((list, at) => [list.name, at]));

	const written = chosen.map((list, at): PlaylistChange => {
		const before = onTop(stick, list.name);
		const had = new Set(before?.trackIds);
		const change = lastNamed.get(list.name) === at ? changeOf(before, list) : "overwritten";
		const fateOf = (id: number) => (isCopied.has(id) ? "copied" : had.has(id) ? "kept" : "added");
		return {
			origin: list.origin,
			name: list.name,
			change,
			songs: list.trackIds.flatMap((id) => refs([id]).map((ref) => ({ ...ref, fate: fateOf(id) }))),
			takenOut:
				change === "updated"
					? refs((before?.trackIds ?? []).filter((id) => !list.trackIds.includes(id)))
					: [],
			bytes: sizeOf(songs, list.trackIds),
			copyBytes: sizeOf(
				songs,
				list.trackIds.filter((id) => isCopied.has(id)),
			),
		};
	});
	const others = stick.playlists
		.filter((p) => !p.isFolder && !(p.parentId === 0 && lastNamed.has(p.name)))
		.map(
			(p): PlaylistChange => ({
				origin: { kind: "drive", id: p.id, folders: foldersOf(stick.playlists, p) },
				name: p.name,
				change: usbMode === "add" ? "kept" : "removed",
				songs: refs(p.trackIds).map((ref) => ({ ...ref, fate: "kept" })),
				takenOut: [],
				bytes: sizeOf(songs, p.trackIds),
				copyBytes: 0,
			}),
		);
	const deleted =
		usbMode === "replaceAll" ? [...stick.trackIds].filter((id) => !chosenIds.has(id)) : [];
	const copyBytes = sizeOf(songs, copied);
	const folderCopyBytes = usbOutputs.playlistFolders
		? sizeOf(
				songs,
				chosen.flatMap((list) => list.trackIds),
			) - sizeOf(songs, chosenIds)
		: 0;
	return {
		playlists: [...written, ...others],
		foldersRemoved: usbMode === "add" ? 0 : stick.playlists.filter((p) => p.isFolder).length,
		copySongs: copied.length,
		copyBytes,
		folderCopyBytes,
		delete: refs(deleted),
		deleteBytes: sizeOf(songs, deleted),
		neededBytes: copyBytes + folderCopyBytes + HEADROOM,
		formatRemovals: formatRemovals(stick, usbOutputs),
		backsUp: stick.outputs?.rekordbox ?? false,
		geminiUnplayable: usbOutputs.gemini
			? [...chosenIds].filter((id) => {
					const track = songs.get(id);
					return track !== undefined && !isPlayedByGemini(track);
				}).length
			: 0,
	};
}

/** The drive after the export `diff` is of. */
function exportedTo(
	stick: FakeStick,
	chosen: readonly FakeExportList[],
	{ usbMode, usbOutputs }: ExportSelection,
	diff: UsbDiff,
): FakeStick {
	const names = new Map(chosen.map((list) => [list.name, list]));
	const kept = stick.playlists.filter(
		(p) => usbMode === "add" || (p.parentId === 0 && !p.isFolder && names.has(p.name)),
	);
	const replaced = kept.map((p) => {
		const list = p.parentId === 0 && !p.isFolder ? names.get(p.name) : undefined;
		return list === undefined ? p : { ...p, trackIds: [...list.trackIds] };
	});
	const added = [...names.values()].filter((list) => onTop(stick, list.name) === undefined);
	const firstId = Math.max(0, ...stick.playlists.map((p) => p.id)) + 1;
	const deleted = new Set(diff.delete.map((song) => song.trackId));
	return {
		playlists: [
			...replaced,
			...added.map((list, index) => ({
				id: firstId + index,
				parentId: 0,
				name: list.name,
				isFolder: false,
				sortOrder: firstId + index,
				trackIds: [...list.trackIds],
			})),
		],
		trackIds: new Set([
			...[...stick.trackIds].filter((id) => !deleted.has(id)),
			...chosen.flatMap((list) => list.trackIds),
		]),
		outputs: usbOutputs,
		freeBytes: stick.freeBytes - diff.copyBytes - diff.folderCopyBytes + diff.deleteBytes,
	};
}

/**
 * One export to the drive, worked through a step at a time, so the page can send progress the
 * way the real backend does.
 */
export interface UsbExportRun {
	/** The formats being written, which decide the steps. */
	outputs: UsbOutputs;
	/** The songs copied, by file name, in the order they are. */
	songs: readonly string[];
	/** The drive once it is done, and what `export_to_usb` answers. */
	finish: () => { stick: FakeStick; report: UsbExportReport };
}

const rekordboxReport = ({ rekordbox, rekordboxFormats }: UsbOutputs) => ({
	rekordbox,
	deviceLibrary: rekordbox && rekordboxFormats.deviceLibrary,
	oneLibrary: rekordbox && rekordboxFormats.oneLibrary,
	oneLibraryError: null,
});

const seratoReport = (on: boolean, written: number, removed: number) => ({
	seratoCrates: on ? written : null,
	seratoCratesRemoved: on ? removed : 0,
	seratoError: null,
});

const geminiReport = (songs: number, playlists: number, unplayable: number) => ({
	tracks: songs,
	playlists,
	playlistsLeftOut: 0,
	waveforms: songs,
	covers: 0,
	unplayable,
	longPaths: 0,
	backup: null,
});

export function usbExportOf(
	stick: FakeStick,
	chosen: readonly FakeExportList[],
	selection: ExportSelection,
	tracks: readonly Track[],
): UsbExportRun {
	const diff = usbDiffOf(stick, chosen, selection, tracks);
	const { usbOutputs: outputs } = selection;
	const chosenIds = new Set(chosen.flatMap((list) => list.trackIds));
	const copied = tracks.filter((t) => chosenIds.has(t.id) && !stick.trackIds.has(t.id));
	const removed = diff.playlists.filter((p) => p.change === "removed").length;
	const written = new Set(chosen.map((list) => list.name)).size;
	const songs = chosenIds.size;
	return {
		outputs,
		songs: copied.map((track) => relOf(track).join("/")),
		finish: () => {
			const after = exportedTo(stick, chosen, selection, diff);
			return {
				stick: after,
				report: {
					copied: diff.copySongs,
					alreadyThere: songs - diff.copySongs,
					bytesCopied: diff.copyBytes,
					analyzed: outputs.rekordbox ? diff.copySongs : 0,
					regridded: 0,
					playlists: written,
					playlistsRemoved: removed + diff.foldersRemoved,
					songsDeleted: diff.delete.length,
					bytesFreed: diff.deleteBytes,
					libraryTracks: after.trackIds.size,
					backup: diff.backsUp ? "/PIONEER/manplay-backup/2026-11-21-101500" : null,
					...rekordboxReport(outputs),
					...seratoReport(outputs.serato, written, removed),
					virtualDjLists: outputs.virtualDj ? written : null,
					virtualDjListsRemoved: 0,
					virtualDjError: null,
					gemini: outputs.gemini ? geminiReport(songs, written, diff.geminiUnplayable) : null,
					geminiError: null,
					playlistFolders: outputs.playlistFolders
						? { songs, copies: 0, bytesCopied: 0, moved: 0, tooLong: 0, inTheWay: 0 }
						: null,
					playlistFoldersError: null,
					failed: [],
				},
			};
		},
	};
}
