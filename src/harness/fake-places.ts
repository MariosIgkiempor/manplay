import type {
	Activity,
	AuditIssue,
	Clash,
	DeletedItem,
	DeleteHold,
	DuplicateGroup,
	ExportSelection,
	FileRemoval,
	FsEntry,
	Handling,
	ImportFolder,
	ImportFolderId,
	ImportGroup,
	ImportScan,
	ImportTrack,
	LibraryChangeBatch,
	MissingTrack,
	NeedsYouReason,
	PickerPlace,
	RekordboxStatus,
	RemovedSong,
	RunFile,
	SyncAction,
	SyncRun,
	SyncTarget,
	TargetService,
	Track,
	UsbDrive,
	UsbEdit,
	UsbPlaylist,
} from "#/lib/api.ts";
import { within } from "#/lib/usb-library.ts";
import { DAY, LIBRARY_ROOT, NOW } from "./fake-library.ts";

/** Sources and destinations the harness pretends are set up: two sync destinations (one with
 * work waiting, one in sync), a USB stick, a rekordbox file, iTunes and a Downloads folder. */

export const DOWNLOADS_FOLDER = "/Users/dj/Downloads";
export const USB_MOUNT = "/Volumes/DJ STICK";
export const NAS_TARGET_ID = 1;
export const R2_TARGET_ID = 2;

/** The service a destination's `tailnet` and `machine` name, read as `db::TargetService::parse` does. */
export function serviceOf(tailnet: string, machine: string): TargetService {
	return tailnet.startsWith("r2:")
		? { kind: "r2", account: tailnet.slice("r2:".length), bucket: machine }
		: { kind: "tailscale", tailnet, machine };
}

/** The Remote Library and a Backup. How many songs each holds is counted when they are listed. */
export function buildTargets(): SyncTarget[] {
	return [
		{
			id: NAS_TARGET_ID,
			tailnet: "tail1234.ts.net",
			machine: "studio-nas",
			path: ["Music", "DJ Library"],
			service: serviceOf("tail1234.ts.net", "studio-nas"),
			syncedTracks: 0,
			role: "remoteLibrary",
			libraryName: "Booth Library",
		},
		{
			id: R2_TARGET_ID,
			tailnet: "r2:4f1c9a",
			machine: "manplay-backup",
			path: ["library"],
			service: serviceOf("r2:4f1c9a", "manplay-backup"),
			syncedTracks: 0,
			role: "backup",
			libraryName: null,
		},
	];
}

/** A song's place on a destination: Artist / Album / file. */
export function relOf(track: Track): string[] {
	return track.path.slice(LIBRARY_ROOT.length + 1).split("/");
}

const NO_EXTRAS = {
	from: null,
	remoteSize: null,
	note: null,
	optional: false,
	tags: null,
	localSize: null,
	merge: null,
	duplicateOf: null,
	place: null,
	handling: null,
};

const AUTOMATIC: Handling = { how: "automatic" };
const needsYou = (why: NeedsYouReason): Handling => ({ how: "needsYou", why });

/** Songs on the NAS that nobody has in their library: new there, and one the library has as MP3. */
export const NAS_ONLY = [
	{
		rel: ["Odessa Vale", "Paper Lanterns", "08 Quiet Harbour (Live).mp3"],
		size: 12_480_112,
		otherFormat: null,
		handling: needsYou("bringIn"),
	},
	{
		rel: ["Halden", "Fjordlight", "07 Distant Tide.flac"],
		size: 41_802_556,
		otherFormat: "mp3",
		handling: needsYou("bringIn"),
	},
];

function uploadAction(track: Track, id: number): SyncAction {
	return {
		...NO_EXTRAS,
		id,
		targetId: NAS_TARGET_ID,
		kind: "upload",
		rel: relOf(track),
		size: track.size,
		trackId: track.id,
	};
}

/** One of each kind of change a sync review can show. */
/** What a folder with nothing in it would take: every song, uploaded. */
export function buildFirstUploads(tracks: readonly Track[]): SyncAction[] {
	return tracks.map((track, index) => uploadAction(track, index + 1));
}

export function buildNasActions(tracks: readonly Track[]): SyncAction[] {
	const unsynced = tracks.filter((track) => track.syncedCount === 0);
	const synced = tracks.filter((track) => track.syncedCount > 0);
	const at = (index: number) => synced[index] as Track;
	const base = { ...NO_EXTRAS, targetId: NAS_TARGET_ID };
	const uploads = unsynced.map((track, index) => ({
		...uploadAction(track, index + 1),
		handling: AUTOMATIC,
	}));
	const next = uploads.length + 1;
	return [
		...uploads,
		{
			...base,
			id: next,
			kind: "replace",
			handling: AUTOMATIC,
			rel: relOf(at(0)),
			size: at(0).size,
			remoteSize: at(0).size - 48_000,
			note: "The library file is newer",
			trackId: at(0).id,
		},
		{
			...base,
			id: next + 1,
			kind: "move",
			handling: AUTOMATIC,
			rel: relOf(at(3)),
			from: ["Unsorted", relOf(at(3)).at(-1) ?? ""],
			size: at(3).size,
			trackId: at(3).id,
		},
		{
			...base,
			id: next + 2,
			kind: "update",
			handling: AUTOMATIC,
			rel: relOf(at(5)),
			size: at(5).size,
			tags: [
				{ field: "genre", from: "House", to: "Deep House" },
				{ field: "label", from: null, to: "Low Tide Records" },
			],
			trackId: at(5).id,
		},
		{
			...base,
			id: next + 3,
			kind: "merge",
			handling: needsYou("sameTagChanged"),
			rel: relOf(at(8)),
			size: at(8).size,
			merge: [
				{ field: "genre", base: "House", mine: "Deep House", theirs: "House", side: "mine" },
				{ field: "year", base: "2023", mine: "2024", theirs: "2022", side: null },
			],
			trackId: at(8).id,
		},
		{
			...base,
			id: next + 4,
			kind: "conflict",
			handling: needsYou("changedOnBoth"),
			rel: relOf(at(12)),
			size: at(12).size,
			remoteSize: at(12).size + 120_000,
			localSize: at(12).size,
			note: "Both copies changed since the last sync",
			trackId: at(12).id,
		},
		{
			...base,
			id: next + 5,
			kind: "delete",
			handling: needsYou("removedFromLibrary"),
			rel: ["Old Rips", "Unknown Artist", "track 07 (final) (2).mp3"],
			size: 9_812_344,
			optional: true,
			trackId: null,
		},
		{
			...base,
			id: next + 6,
			kind: "delete",
			handling: needsYou("duplicate"),
			rel: ["Mira Solène", "Glasshouse", "01 Glasshouse (copy).mp3"],
			size: 11_204_113,
			trackId: null,
			duplicateOf: at(1).id,
		},
		{
			...base,
			id: next + 7,
			kind: "sidecar",
			handling: needsYou("systemFile"),
			rel: [...relOf(at(1)).slice(0, -1), `._${relOf(at(1)).at(-1) ?? ""}`],
			size: 4_096,
			trackId: null,
			place: "destination",
		},
		{
			...base,
			id: next + 8,
			kind: "sidecar",
			handling: needsYou("systemFile"),
			rel: [relOf(at(2))[0] ?? "", "._Album"],
			size: 4_096,
			trackId: null,
			place: "destination",
		},
		{
			...base,
			id: next + 9,
			kind: "sidecar",
			handling: needsYou("systemFile"),
			rel: [...relOf(at(4)).slice(0, -1), `._${relOf(at(4)).at(-1) ?? ""}`],
			size: 4_096,
			trackId: null,
			place: "library",
		},
		...NAS_ONLY.map(
			({ rel, size, handling }, index): SyncAction => ({
				...base,
				id: next + 10 + index,
				kind: "delete",
				rel,
				size,
				optional: true,
				trackId: null,
				handling,
			}),
		),
	];
}

export function buildSyncHistory(): SyncRun[] {
	const nas = { targetId: NAS_TARGET_ID, tailnet: "tail1234.ts.net", machine: "studio-nas" };
	const run = (id: number, daysAgo: number, counts: Partial<SyncRun>): SyncRun => ({
		...nas,
		id,
		path: ["Music", "DJ Library"],
		startedAt: NOW - daysAgo * DAY - 190,
		finishedAt: NOW - daysAgo * DAY,
		uploaded: 0,
		skipped: 0,
		failed: 0,
		deleted: 0,
		firstError: null,
		errors: [],
		batch: id,
		...counts,
	});
	return [
		run(UNREACHED_RUN, 0.02, {
			failed: 1,
			firstError: "studio-nas is out of reach",
			errors: ["studio-nas is out of reach"],
		}),
		run(4, 1, { uploaded: 13, deleted: 1, skipped: 96 }),
		...Array.from({ length: IDLE_RUNS.count }, (_, i) =>
			run(IDLE_RUNS.first + i, 1.05 + i * 0.01, { skipped: 109 }),
		),
		run(5, 3, { skipped: 107 }),
		run(6, 4, { uploaded: 2, deleted: 1, skipped: 106 }),
		run(3, 6, {
			uploaded: 2,
			skipped: 101,
			failed: 2,
			firstError: "studio-nas did not answer in time",
			errors: [
				"Kaito Brandt/Signal Loss/03 Hollow Static.mp3: studio-nas did not answer in time",
				"Kaito Brandt/Signal Loss/04 Open Rooms.mp3: studio-nas did not answer in time",
			],
		}),
		run(2, 14, { uploaded: 41, skipped: 60, deleted: 2 }),
		{
			...run(1, 9, { uploaded: 77 }),
			targetId: R2_TARGET_ID,
			tailnet: "r2:4f1c9a",
			machine: "manplay-backup",
			path: ["library"],
		},
	];
}

export function buildActivity(source: string): Activity[] {
	if (source === "rekordbox") {
		return [
			{
				id: 3,
				source,
				startedAt: NOW - 2 * DAY - 2,
				finishedAt: NOW - 2 * DAY,
				ok: 61,
				skipped: 0,
				failed: 0,
				items: ["Friday Warm-up", "Peak Time", "Sets/Friday", "New This Month"],
				errors: [],
			},
		];
	}
	return [
		{
			id: source === "import:1" ? 1 : 2,
			source,
			startedAt: NOW - 3 * DAY - 40,
			finishedAt: NOW - 3 * DAY,
			ok: 7,
			skipped: 1,
			failed: source === "import:2" ? 1 : 0,
			items: ["Odessa Vale — Paper Lanterns", "Halden — Fjordlight"],
			errors: source === "import:2" ? ["Purchased/Old Song.m4p: protected file"] : [],
		},
	];
}

export const REKORDBOX_STATUS: RekordboxStatus = {
	path: "/Users/dj/Documents/dubpl8-rekordbox.xml",
	exportedAt: NOW - 2 * DAY,
	playlists: 5,
	tracks: 61,
	error: null,
};

export const DEFAULT_SELECTION: ExportSelection = {
	playlists: [1, 2],
	tags: ["Sets/Friday"],
	tagOnly: [],
	smart: [1, 10],
	computed: [],
	usbMode: "add",
	usbOutputs: {
		rekordbox: true,
		serato: true,
		virtualDj: false,
		gemini: false,
		playlistFolders: false,
		rekordboxFormats: { deviceLibrary: true, oneLibrary: true },
	},
	usbFolderFileNames: [{ tag: "fileName" }],
};

/** The Downloads folder you pick from, and an iTunes folder that converts AAC and imports all. */
export const IMPORT_FOLDERS: ImportFolder[] = [
	{
		id: 1 as ImportFolderId,
		path: DOWNLOADS_FOLDER,
		enabled: true,
		convertAac: false,
		autoImport: false,
	},
	{
		id: 2 as ImportFolderId,
		path: "/Users/dj/Music/iTunes/iTunes Media",
		enabled: true,
		convertAac: true,
		autoImport: true,
	},
];

export const USB_DRIVES: UsbDrive[] = [
	{
		id: "usb-7C2A-11F0",
		name: "DJ STICK",
		mount: USB_MOUNT,
		filesystem: "FAT32",
		totalBytes: 64_000_000_000,
		freeBytes: 41_300_000_000,
		writable: true,
		hasLibrary: true,
		hasOneLibrary: true,
	},
];

/** The drive's playlists after an edit, and the new one's id for a `create`. */
export function editUsbPlaylists(playlists: readonly UsbPlaylist[], edit: UsbEdit) {
	const change = (id: number, with_: (p: UsbPlaylist) => Partial<UsbPlaylist>) =>
		playlists.map((p) => (p.id === id ? { ...p, ...with_(p) } : p));
	switch (edit.kind) {
		case "rename":
			return { playlists: change(edit.id, () => ({ name: edit.name })), created: null };
		case "move":
			return { playlists: change(edit.id, () => ({ parentId: edit.parentId })), created: null };
		case "removeTracks":
			return {
				playlists: change(edit.playlistId, (p) => ({
					trackIds: p.trackIds.filter((_, at) => !edit.positions.includes(at)),
				})),
				created: null,
			};
		case "delete": {
			const gone = within(playlists, edit.id);
			return { playlists: playlists.filter((p) => !gone.has(p.id)), created: null };
		}
		case "create": {
			const { parentId, name, folder: isFolder } = edit;
			const id = Math.max(0, ...playlists.map((p) => p.id)) + 1;
			const made = { id, parentId, name, isFolder, sortOrder: id, trackIds: [] };
			return { playlists: [...playlists, made], created: id };
		}
	}
}

function importTrack(
	file: string,
	title: string,
	artist: string,
	album: string,
	status: ImportTrack["status"],
	entry: string | null,
	archive: string,
): ImportTrack {
	return {
		src: { path: `${DOWNLOADS_FOLDER}/${archive}`, entry },
		file,
		title,
		artist,
		size: 9_400_000 + title.length * 61_000,
		status,
		sameAs: status === "sameAudio" ? "Mira Solène — Glasshouse" : null,
		album,
		track: null,
		disc: null,
		year: "2026",
		genre: "House",
		label: "Sundial",
		bpm: "124",
		key: "Am",
		durationMs: 312_000 + title.length * 2100,
		bitrate: 320,
		sampleRate: 44_100,
		hasArt: status !== "duplicate",
	};
}

function importGroup(
	id: number,
	kind: ImportGroup["kind"],
	origin: string,
	artist: string,
	album: string,
	tracks: ImportTrack[],
): ImportGroup {
	return {
		id,
		kind,
		origin,
		fromZip: origin.endsWith(".zip"),
		modified: NOW - id * 5 * 3600,
		artist,
		album,
		tracks,
		images: [],
	};
}

export function buildImportScan(): ImportScan {
	const zip = "Odessa Vale - Lantern Remixes.zip";
	const remix = (number: number, title: string, status: ImportTrack["status"] = "new") =>
		importTrack(
			`0${number} ${title}.mp3`,
			title,
			"Odessa Vale",
			"Lantern Remixes",
			status,
			`0${number} ${title}.mp3`,
			zip,
		);
	const loose = (title: string, artist: string, status: ImportTrack["status"]) =>
		importTrack(
			`${artist} - ${title}.mp3`,
			title,
			artist,
			"",
			status,
			null,
			`${artist} - ${title}.mp3`,
		);
	return {
		groups: [
			importGroup(1, "album", zip, "Odessa Vale", "Lantern Remixes", [
				remix(1, "Golden Hours (Halden Remix)"),
				remix(2, "Paper Tide (Nuit Blanche Dub)"),
				remix(3, "Silver Rooms (Extended Mix)"),
				remix(4, "Open Current (Kaito Brandt Remix)", "sameAudio"),
				remix(5, "Falling Mirrors (Instrumental)", "duplicate"),
			]),
			importGroup(2, "single", "Velvet Circuit - Low Signal.mp3", "Velvet Circuit", "", [
				loose("Low Signal", "Velvet Circuit", "new"),
			]),
			importGroup(3, "single", "Sable Ferro - Iron Static.mp3", "Sable Ferro", "", [
				loose("Iron Static", "Sable Ferro", "inLibrary"),
			]),
		],
		alreadyInLibrary: 14,
		errors: 1,
	};
}

/**
 * Downloads as the tutorial finds it: every song of the made-up library, loose or in zips, none
 * of them in the library yet.
 */
export function buildTutorialImportScan(pending: readonly Track[]): ImportScan {
	const albums = new Map<string, Track[]>();
	for (const track of pending) {
		const key = `${track.artist} - ${track.album}`;
		albums.set(key, [...(albums.get(key) ?? []), track]);
	}
	const groups = [...albums].map(([name, tracks], index) => {
		const first = tracks[0];
		const archive = index % 2 === 0 ? `${name}.zip` : name;
		const songs = tracks.map((track, position) => {
			// Numbered like a release's files, so two songs sharing a title stay two files.
			const file = `${String(position + 1).padStart(2, "0")} ${track.title}.mp3`;
			return {
				...importTrack(
					file,
					track.title,
					track.artist,
					track.album,
					"new",
					archive.endsWith(".zip") ? file : null,
					archive,
				),
				// A folder's songs are files of their own; a zip's are entries in the one file.
				...(archive.endsWith(".zip")
					? {}
					: { src: { path: `${DOWNLOADS_FOLDER}/${archive}/${file}`, entry: null } }),
				bpm: "",
				key: "",
			};
		});
		return importGroup(index + 1, "album", archive, first?.artist ?? "", first?.album ?? "", songs);
	});
	return { groups, alreadyInLibrary: 0, errors: 0 };
}

export function buildMissing(tracks: readonly Track[]): MissingTrack[] {
	return tracks.slice(60, 62).map((track, index) => ({
		id: 9000 + index,
		path: track.path.replace(".mp3", " (old).mp3"),
		title: track.title,
		artist: track.artist,
		album: track.album,
		removedAt: NOW + (12 - index * 5) * DAY,
	}));
}

/** One copy of a song in a group of duplicates, as the Duplicates panel lists it. */
function duplicateCopyOf(track: Track, path: string, id: number): DuplicateGroup["tracks"][number] {
	return {
		id,
		path,
		title: track.title,
		artist: track.artist,
		album: track.album,
		size: track.size,
		embeddedCues: [],
	};
}

/** The song the tutorial stores twice, and where its spare copy sits. */
const TUTORIAL_DUPLICATE_AT = 20;

/** Where the tutorial's spare copy of a song is: the same name, in a folder of strays. */
export function tutorialDuplicatePath(tracks: readonly Track[]): string | null {
	const song = tracks[TUTORIAL_DUPLICATE_AT];
	return song === undefined ? null : `${LIBRARY_ROOT}/Unsorted/${song.title}.mp3`;
}

/**
 * The tutorial's one pair: nothing in the names says which copy to keep, so the group waits for
 * a choice.
 */
export function buildTutorialDuplicates(tracks: readonly Track[]): DuplicateGroup[] {
	const song = tracks[TUTORIAL_DUPLICATE_AT];
	const spare = tutorialDuplicatePath(tracks);
	if (song === undefined || spare === null) {
		return [];
	}
	return [
		{
			key: "fp-tutorial-duplicate",
			kind: "sameAudio",
			tracks: [duplicateCopyOf(song, song.path, song.id), duplicateCopyOf(song, spare, 9100)],
		},
	];
}

export function buildDuplicates(tracks: readonly Track[]): DuplicateGroup[] {
	const copyOf = duplicateCopyOf;
	const original = (track: Track) => copyOf(track, track.path, track.id);
	const folder = (track: Track) => track.path.slice(0, track.path.lastIndexOf("/"));
	const stem = (track: Track) => track.path.slice(track.path.lastIndexOf("/") + 1, -".mp3".length);
	const [a, b, c, d] = [20, 41, 57, 88].map((i) => tracks[i] as Track) as [
		Track,
		Track,
		Track,
		Track,
	];
	return [
		{
			// Same name in two folders: nothing in the names says which is the copy.
			key: "fp-duplicate-1",
			kind: "sameAudio",
			tracks: [original(a), copyOf(a, `${LIBRARY_ROOT}/Unsorted/${a.title}.mp3`, 9100)],
		},
		{
			// Converted twice from one Apple Music file: each encode has audio of its own.
			key: "source:/Users/demo/Music/iTunes/b.m4a",
			kind: "sameSource",
			tracks: [
				original(b),
				copyOf(b, `${folder(b)}/${stem(b)} (1).mp3`, 9101),
				copyOf(b, `${folder(b)}/${stem(b)} (2).mp3`, 9102),
			],
		},
		{
			key: "fp-duplicate-3",
			kind: "sameAudio",
			tracks: [
				original(c),
				{
					...copyOf(c, `${LIBRARY_ROOT}/Downloads/${stem(c)} - Copy.mp3`, 9103),
					embeddedCues: ["serato"],
				},
			],
		},
		{
			key: "fp-duplicate-4",
			kind: "sameAudio",
			tracks: [original(d), copyOf(d, `${folder(d)}/${stem(d)} copy 2.mp3`, 9104)],
		},
	];
}

export function buildAuditIssues(tracks: readonly Track[]): AuditIssue[] {
	const at = (index: number) => (tracks[index] as Track).path;
	const fixable = (path: string, kind: AuditIssue["kind"], message: string): AuditIssue => ({
		path,
		kind,
		message,
		fixable: true,
		place: null,
	});
	const needsAlbum = (name: string): AuditIssue => ({
		path: `${LIBRARY_ROOT}/Unsorted/${name}`,
		kind: "misplaced",
		message: "Not in an Artist/Album folder, and the file has no album tag",
		fixable: false,
		place: { artist: "Tomas Reyerson", album: null },
	});
	return [
		fixable(at(70).replace(".mp3", ".flac"), "notMp3", "FLAC file, not MP3"),
		fixable(at(71).replace(".mp3", ".wav"), "notMp3", "WAV file, not MP3"),
		fixable(at(33), "tagVersion", "Tags are ID3v2.4; CDJs read ID3v2.3"),
		fixable(at(34), "tagVersion", "Tags are ID3v2.4; CDJs read ID3v2.3"),
		fixable(at(35), "tagVersion", "Tags are ID3v2.4; CDJs read ID3v2.3"),
		fixable(
			`${LIBRARY_ROOT}/Downloads/Hollow Signal (Dub).mp3`,
			"misplaced",
			"Belongs in Halden/Fjordlight",
		),
		fixable(
			`${LIBRARY_ROOT}/Downloads/Hollow Signal (Dub).mp3`,
			"tagVersion",
			"Tags are ID3v2.4; CDJs read ID3v2.3",
		),
		needsAlbum("untitled bounce 3.mp3"),
		needsAlbum("untitled bounce 4.mp3"),
		{
			path: "/Volumes/Old Drive/stray.mp3",
			kind: "misplaced",
			message: "Misplaced: outside the library",
			fixable: false,
			place: null,
		},
	];
}

export const CLASHES: Clash[] = [
	{
		id: 1,
		kind: "playlist",
		name: "Peak Time",
		keeps: { uid: "pl-keeps", id: 2, scope: "shared", name: "Peak Time", songs: 24 },
		held: { uid: "pl-held", id: 6, scope: "shared", name: "Peak Time (studio-mac)", songs: 19 },
	},
];

export const RECENTLY_DELETED: DeletedItem[] = [
	{
		kind: "playlist",
		uid: "deleted-1",
		name: "NYE 2025",
		by: "This device",
		at: NOW - 4 * DAY,
		songs: 38,
	},
	{
		kind: "tag",
		uid: "deleted-2",
		name: "Genre/Trance",
		by: "studio-mac",
		at: NOW - 21 * DAY,
		songs: 6,
	},
];

const NO_CHANGE = {
	standing: "existing",
	renamedFrom: null,
	mergedInto: null,
	rulesChanged: false,
	iconChanged: false,
	oneOfChanged: false,
	exportNameChanged: false,
	namingChanged: false,
	moved: false,
	groupByChanged: false,
	songsAdded: 0,
	songsRemoved: 0,
	songsMoved: 0,
	count: 0,
} as const;

/** What other devices changed lately, one entry per sync. */
export const LIBRARY_CHANGES: LibraryChangeBatch[] = [
	{
		id: (NOW - 140) * 1000,
		at: NOW - 140,
		by: ["studio-mac"],
		undone: false,
		changes: [
			{
				...NO_CHANGE,
				kind: "playlist",
				name: "Friday warmup",
				standing: "created",
				songsAdded: 24,
			},
			{ ...NO_CHANGE, kind: "tag", name: "Genre/House", songsAdded: 6, songsRemoved: 1 },
			{ ...NO_CHANGE, kind: "smart_playlist", name: "Peak 126+", rulesChanged: true },
			{ ...NO_CHANGE, kind: "analysis", name: "", count: 31 },
			{ ...NO_CHANGE, kind: "cues", name: "", count: 4 },
			{ ...NO_CHANGE, kind: "song_tags", name: "", count: 12 },
		],
	},
	{
		id: (NOW - 2 * DAY) * 1000,
		at: NOW - 2 * DAY,
		by: ["studio-mac", "tour-laptop"],
		undone: false,
		changes: [
			{ ...NO_CHANGE, kind: "playlist", name: "Closing", renamedFrom: "Last hour", songsMoved: 3 },
			{ ...NO_CHANGE, kind: "tag", name: "Energy/Low", standing: "deleted" },
			{ ...NO_CHANGE, kind: "library_setting", name: "Key notation" },
			{ ...NO_CHANGE, kind: "covers", name: "", count: 3 },
			{ ...NO_CHANGE, kind: "songs_moved", name: "", count: 4 },
			{ ...NO_CHANGE, kind: "songs_added", name: "", count: 2 },
		],
	},
	{
		id: (NOW - 9 * DAY) * 1000,
		at: NOW - 9 * DAY,
		by: ["tour-laptop"],
		undone: true,
		changes: [{ ...NO_CHANGE, kind: "tag", name: "Vocal", songsAdded: 112 }],
	},
];

/** Deletions a sync held back for a choice. */
export const DELETE_HOLD: DeleteHold = {
	count: 31,
	by: ["tour-laptop"],
	names: ["Genre/Techno", "Genre/Techno/Hard", "Genre/Techno/Dub", "Festival 2026", "B2B ideas"],
	at: NOW - 900,
};

const REMOVED_HERE = { by: "tour-laptop", here: false, onThisDevice: "file" } as const;

/** Songs whose removal waits for the user, for several reasons. */
export const FILE_REMOVALS: FileRemoval[] = [
	...Array.from(
		{ length: 28 },
		(_, i): FileRemoval => ({
			...REMOVED_HERE,
			why: "tooMany",
			count: 28,
			audioFp: `removed-many-${i + 1}`,
			title: `Festival tool ${i + 1}`,
			artist: "Various",
			path: `Festival 2026/Festival tool ${i + 1}.mp3`,
			at: NOW - 3600,
		}),
	),
	{
		...REMOVED_HERE,
		why: "editedAfter",
		editedBy: "studio-mac",
		editedAt: NOW - 1800,
		audioFp: "removed-1",
		title: "Glue",
		artist: "Bicep",
		path: "Bicep/Bicep/Glue.flac",
		at: NOW - 3600,
	},
	{
		...REMOVED_HERE,
		why: "missingOnly",
		audioFp: "removed-2",
		title: "Opal (Four Tet Remix)",
		artist: "Bicep",
		path: "Bicep/Singles/Opal (Four Tet Remix).mp3",
		at: NOW - 3500,
	},
	{
		...REMOVED_HERE,
		why: "missingOnly",
		onThisDevice: "streamed",
		audioFp: "removed-4",
		title: "Lost Signal",
		artist: "Kas",
		path: "Kas/Singles/Lost Signal.mp3",
		at: NOW - 3300,
	},
];

/** The streamed song the fake Remote Library has no file of any more: it cannot be kept. */
export const STREAMED_REMOVAL_WITHOUT_FILE = "removed-4";

/** Songs removed for everyone: three at once, and one whose file is no longer kept. */
export const REMOVED_SONGS: RemovedSong[] = [
	...["Doorway", "Northbound", "Second Wind"].map(
		(title, i): RemovedSong => ({
			audioFp: `gone-${i + 1}`,
			title,
			artist: "Overmono",
			path: `Overmono/Singles/${title}.flac`,
			by: "tour-laptop",
			here: false,
			onThisDevice: "nothing",
			at: NOW - 2 * DAY,
			deletion: "tour-laptop-1",
			keptUntil: NOW + 28 * DAY + 60,
		}),
	),
	{
		audioFp: "gone-9",
		title: "Old Demo",
		artist: "Kas",
		path: "Kas/Demos/Old Demo.mp3",
		by: "booth-macbook",
		here: true,
		onThisDevice: "nothing",
		at: NOW - 40 * DAY,
		deletion: "booth-macbook-1",
		keptUntil: null,
	},
];

const pickerFolder = (name: string): FsEntry => ({ name, isDir: true, size: 0, modified: NOW });
const pickerFile = (name: string, size: number): FsEntry => ({
	name,
	isDir: false,
	size,
	modified: NOW,
});

/** The file picker's sidebar on this made-up computer. */
export const PICKER_PLACES: PickerPlace[] = [
	{ kind: "home", name: "dj", path: "/Users/dj" },
	{ kind: "desktop", name: "Desktop", path: "/Users/dj/Desktop" },
	{ kind: "documents", name: "Documents", path: "/Users/dj/Documents" },
	{ kind: "downloads", name: "Downloads", path: DOWNLOADS_FOLDER },
	{ kind: "music", name: "Music", path: "/Users/dj/Music" },
	{ kind: "volume", name: "Macintosh HD", path: "/" },
	{ kind: "volume", name: "DJ STICK", path: USB_MOUNT },
];

/** What the file picker finds outside the library, by folder. A folder not listed is empty. */
export const PICKER_FOLDERS: Readonly<Record<string, FsEntry[]>> = {
	"/": [pickerFolder("Users"), pickerFolder("Volumes")],
	"/Users": [pickerFolder("dj")],
	"/Users/dj": ["Desktop", "Documents", "Downloads", "Music", "Pictures"].map(pickerFolder),
	"/Users/dj/Documents": [pickerFolder("Sets"), pickerFile("dubpl8-rekordbox.xml", 482_113)],
	[DOWNLOADS_FOLDER]: [
		pickerFolder("Bandcamp"),
		pickerFolder("Promos 2026"),
		pickerFile("Around the World (Edit).mp3", 9_402_113),
		pickerFile("Promo pack.zip", 148_220_001),
	],
	"/Users/dj/Music": [pickerFolder("Library"), pickerFolder("New Arrivals")],
	"/Users/dj/Pictures": [
		pickerFolder("Covers"),
		pickerFile("Homework.jpg", 412_776),
		pickerFile("Discovery.PNG", 1_204_332),
		pickerFile("Tracklist.txt", 2_114),
	],
	"/Volumes": [pickerFolder("DJ STICK")],
	[USB_MOUNT]: [pickerFolder("Contents"), pickerFolder("PIONEER")],
};

const runFile = (kind: RunFile["kind"], path: string, file: Partial<RunFile> = {}) => ({
	kind,
	path,
	from: null,
	size: null,
	error: null,
	...file,
});

const NO_ANSWER = "studio-nas did not answer in time";

/** What each fake sync did to each file, for the runs `buildSyncHistory` says did something. */
const RUN_FILES: Readonly<Record<number, readonly Omit<RunFile, "n">[]>> = {
	3: [
		runFile("upload", "Mira Solène/Glasshouse/01 Glasshouse.flac", { size: 41_200_000 }),
		runFile("upload", "Kaito Brandt/Signal Loss/03 Hollow Static.mp3", { error: NO_ANSWER }),
		runFile("upload", "Kaito Brandt/Signal Loss/04 Open Rooms.mp3", { error: NO_ANSWER }),
		runFile("move", "Halden/Fjordlight/02 Coast.mp3", {
			from: "Unsorted/02 Coast.mp3",
			size: 9_800_000,
		}),
	],
	5: [
		runFile("update", "Mira Solène/Glasshouse/06 Neon Hours.mp3", { size: 15_200_000 }),
		runFile("update", "Odessa Vale/Paper Lanterns/08 Quiet Harbour.mp3", { size: 12_400_000 }),
	],
	6: [
		runFile("merge", "Kaito Brandt/Signal Loss/01 Low Tide.mp3", { size: 11_900_000 }),
		runFile("move", "Halden/Fjordlight/03 Fjordlight.mp3", {
			from: "Halden/Fjordlight/3 fjordlight.mp3",
			size: 8_100_000,
		}),
		runFile("conflict", "Halden/Fjordlight/05 Undertow.mp3"),
		runFile("sidecar", "Halden/Fjordlight/._05 Undertow.mp3", { size: 4096 }),
	],
};

/** The fake syncs that found nothing to do. */
const IDLE_RUNS = { first: 20, count: 8 };
/** A sync that never reached the machine: it failed at no file. */
const UNREACHED_RUN = 7;

/** What the fake sync runs did, file by file: run 3 had two failures, the rest went through. */
export function buildRunFiles(runId: number): RunFile[] {
	const idle = runId >= IDLE_RUNS.first && runId < IDLE_RUNS.first + IDLE_RUNS.count;
	if (idle || runId === UNREACHED_RUN) {
		return [];
	}
	const files =
		RUN_FILES[runId] ??
		Array.from({ length: 14 }, (_, n) =>
			runFile(
				n === 13 ? "delete" : "upload",
				`Artist ${n % 4}/Album ${n % 3}/${String(n + 1).padStart(2, "0")} Track.mp3`,
				{ size: 8_000_000 + n * 120_000 },
			),
		);
	return files.map((file, n) => ({ n, ...file }));
}
