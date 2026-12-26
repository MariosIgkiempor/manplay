import type {
	BackupStatus,
	DeleteHold,
	Device,
	DifferingCues,
	DuplicateGroup,
	EditHistoryEntry,
	EditHistoryQuery,
	ExportSelection,
	FileRemoval,
	FsEntry,
	Handling,
	HistoryDeviceEdits,
	IgnoreRule,
	ImportFolderId,
	ItemKind,
	LastLibrarySync,
	LibraryChangeBatch,
	LibraryHome,
	LibraryOrigin,
	NamePart,
	NameTemplate,
	ReleaseId,
	RemovedSong,
	Restore,
	Restored,
	RestoreState,
	RestoreView,
	RunFile,
	Scope,
	SmartItem,
	SmartListing,
	SmartPlace,
	SmartRules,
	SmartSave,
	SyncAction,
	SyncRun,
	SyncTarget,
	Tag,
	TagOrder,
	TargetRole,
	Track,
	TrackAnalysis,
	UsbEdit,
	UsbExportReport,
	WordTag,
} from "#/lib/api.ts";
import {
	controlSchema,
	deckIdSchema,
	outputChoiceSchema,
	smartFolderIdSchema,
	smartFolderKindSchema,
	smartFolderNameSchema,
	TAGS_BY_NAME,
	tagOrderSchema,
} from "#/lib/api.ts";
import type { Cue, CueEdit } from "#/lib/cues.ts";
import { filterByRules, matchRules } from "#/lib/filter-rules.ts";
import { tagIconSchema } from "#/lib/item-labels.ts";
import { movedAfter } from "#/lib/list-reorder.ts";
import { GENERATED, nameParts, nameText, namingIcons } from "#/lib/smart-name.ts";
import { TAG_SEP, tagWithin, trackHasTag } from "#/lib/tag-tree.ts";
import { CHAPTER_IDS, type ChapterId } from "#/lib/tutorial.ts";
import {
	type BackupWork,
	backupWork,
	type FakeBackup,
	newBackup,
	settledBackup,
	viewOf,
} from "./fake-backups.ts";
import { buildEditHistory } from "./fake-edits.ts";
import { buildTutorialEditHistory } from "./fake-history.ts";
import {
	buildAnalysis,
	buildPlaylists,
	buildSmartFolders,
	buildSmartPlaylists,
	buildTags,
	buildTracks,
	DAY,
	type FakePlaylist,
	fakeSmart,
	LIBRARY_ROOT,
	NOW,
} from "./fake-library.ts";
import {
	createPerformSimulator,
	DDJ_400,
	NOTHING_PLUGGED_IN,
	type PerformSimulator,
	playingSet,
	type SimHotCueChange,
	type SimSong,
} from "./fake-perform.ts";
import {
	buildActivity,
	buildAuditIssues,
	buildDuplicates,
	buildFirstUploads,
	buildImportScan,
	buildMissing,
	buildNasActions,
	buildRunFiles,
	buildSyncHistory,
	buildTargets,
	buildTutorialDuplicates,
	buildTutorialImportScan,
	CLASHES,
	DEFAULT_SELECTION,
	DELETE_HOLD,
	DOWNLOADS_FOLDER,
	FILE_REMOVALS,
	IMPORT_FOLDERS,
	LIBRARY_CHANGES,
	NAS_ONLY,
	NAS_TARGET_ID,
	PICKER_FOLDERS,
	PICKER_PLACES,
	R2_TARGET_ID,
	RECENTLY_DELETED,
	REKORDBOX_STATUS,
	REMOVED_SONGS,
	relOf,
	STREAMED_REMOVAL_WITHOUT_FILE,
	serviceOf,
	tutorialDuplicatePath,
	USB_MOUNT,
} from "./fake-places.ts";
import {
	contentsOf,
	NOT_RESTORING,
	OLD_DEVICE,
	RESTORED_VIEW,
	restoreStates,
} from "./fake-restore.ts";
import {
	createSmartFolder,
	deleteSmartFolder,
	type FakeSmartFolders,
	folderOf,
	inSentOrder,
	moveSmartItem,
	placedPlaylists,
	placeLast,
	renameSmartFolder,
	setSmartFolderGroupBy,
	setSmartFolderScope,
	smartTreeOf,
} from "./fake-smart-tree.ts";
import {
	driveWith,
	EMPTY_STICK,
	editStick,
	type FakeExportList,
	type FakeStick,
	formatsOn,
	libraryOn,
	sizesOf,
	songRefOf,
	type UsbExportRun,
	usbDiffOf,
	usbExportOf,
	usedStick,
} from "./fake-usb.ts";
import {
	type Given,
	NOTHING_GIVEN,
	type SortedLibrary,
	sorted,
	tidied,
} from "./tutorial-sorted.ts";

/**
 * The backend the harness runs the app against: every Tauri command answered from memory.
 * Reads return the made-up library; the common edits (playlists, tags, settings) change it so a
 * click shows its result, and the rest succeed without doing anything.
 */

/**
 * `full`: a library with every source and destination set up. `empty`: a first launch.
 * `large`: `full` with about 1,400 songs, for how the app holds up at a real library's size.
 * `restored`: `full` on a new computer, just restored from the old one's Backup.
 * `usb-…`: `full` with another USB drive plugged in: `usb-first` an empty one, `usb-changes` one
 * whose last export removed what was not chosen, `usb-tight` a nearly full one, and `usb-gemini`
 * one for Gemini players, with some songs they cannot load.
 * `perform-set`: `full` with a DDJ-400 plugged in and both decks of performance mode playing.
 */
export type Scenario =
	| "full"
	| "empty"
	| "large"
	| "restored"
	| "newer-library"
	| "tutorial"
	| "perform-set"
	| UsbScenario;
type UsbScenario = "usb-first" | "usb-changes" | "usb-tight" | "usb-gemini" | "usb-emoji";

/**
 * `tutorial`: a first launch with the made-up library's songs waiting in Downloads. Importing,
 * analysing and editing change it, so the tutorial can build a library step by step.
 */
export const SCENARIOS: readonly Scenario[] = [
	"full",
	"empty",
	"large",
	"restored",
	"newer-library",
	"tutorial",
	"usb-first",
	"usb-changes",
	"usb-tight",
	"usb-gemini",
	"perform-set",
	"usb-emoji",
];

/** The scenarios with a library, sources and destinations from the start. */
const SET_UP: ReadonlySet<Scenario> = new Set([
	"full",
	"large",
	"restored",
	"perform-set",
	"usb-first",
	"usb-changes",
	"usb-tight",
	"usb-gemini",
	"usb-emoji",
]);

/** How many times `large` repeats the library. */
const LARGE_COPIES = 12;

/** A command's arguments, by name. */
type Args = ReadonlyMap<string, unknown>;
type Command = (args: Args) => unknown;

/** The layout of the library database the real backend reads (`db::SCHEMA_VERSION`). */
const SCHEMA_VERSION = 3;

/** The device the app is made to run on: a computer, or an iPhone, which streams every song. */
export type FakeDevice = "computer" | "iphone";

/** The page plays the sound on the made-up iPhone too: a browser has no system player to ask. */
const DEVICES: Record<FakeDevice, Device> = {
	computer: {
		songs: "folder",
		drives: "listed",
		player: "page",
		converts: true,
		updatesItself: true,
	},
	iphone: {
		songs: "streamed",
		drives: "picked",
		player: "page",
		converts: false,
		updatesItself: false,
	},
};

const UNSENT_ON_PHONE = 3;

const LIBRARY_NAME = "Booth Library";

const HOME_ON_NAS: LibraryHome = { kind: "target", targetId: NAS_TARGET_ID, name: LIBRARY_NAME };

interface State {
	device: Device;
	/** The drive picked on the made-up iPhone, until it is forgotten. */
	drivePicked: boolean;
	stick: FakeStick;
	/** A newer dubpl8 set up the library, so the backend left it closed. */
	newerLibrary: boolean;
	streamCacheUsed: number;
	streamCacheLimit: number;
	newSharedSongs: "stream" | "download";
	root: string | null;
	tracks: Track[];
	tags: Tag[];
	playlists: FakePlaylist[];
	smart: SmartListing[];
	/** The folders the smart playlists are in. */
	smartFolders: FakeSmartFolders;
	/** The library's name templates, their slots' tags by path. */
	nameTemplates: NameTemplate[];
	/** Exported names put a tag's emoji in place of its words. */
	exportEmoji: boolean;
	settings: Map<string, string | null>;
	services: Map<string, string>;
	/** A Discogs token is saved, so lookups ask Discogs too. */
	discogsToken: boolean;
	selections: Map<string, ExportSelection>;
	deviceName: string;
	/** Whether the shared library syncs on its own. */
	libraryAuto: boolean;
	lastLibrarySync: LastLibrarySync;
	/** Edits made here that wait to be sent. */
	unsent: number;
	/** Where the shared library this device is in is kept; Leave takes it out. */
	home: LibraryHome;
	/** Deletions from another device waiting for a choice, until one is made. */
	deleteHold: DeleteHold | null;
	libraryChanges: LibraryChangeBatch[];
	fileRemovals: FileRemoval[];
	removedSongs: RemovedSong[];
	/** What the library had of the songs deleted here, to put back on Restore. */
	removedTracks: Map<RemovedSong["audioFp"], Track>;
	defaultScope: Scope;
	/** Destination-only files ignored, by destination. */
	ignored: Map<number, IgnoreRule[]>;
	analysis: { keyFormat: "musical" | "camelot"; replaceEdits: boolean };
	/** Paths sent to the Trash: files from the Files page and copies of duplicates. */
	trashed: Set<string>;
	/** The tutorial's library: imports and analysis change it, instead of being made up. */
	tutorial: boolean;
	/** What the tutorial's library holds that no step made. */
	given: Given;
	/** Songs waiting in Downloads to be imported, in the tutorial. */
	pending: Track[];
	/** What analysis finds for each song, by id, in the tutorial. */
	found: Map<number, Pick<Track, "bpm" | "key">>;
	/** What an online lookup finds for the tutorial's messy songs, by id. */
	cleanTags: Map<number, CleanTags>;
	/**
	 * The cover each song shows in place of its album's, by id: a release's picture, or none. Set
	 * where the tutorial needs a song's cover to change.
	 */
	covers: Map<number, ReleaseId | null>;
	/** Grids saved in the grid editor, by track id, so an edit stays edited. */
	grids: Map<number, SavedGrid>;
	/** Cues saved in the grid editor, by track id. */
	cues: Map<number, Cue[]>;
	/** Songs that had other cues here than in the shared library, until one set is picked. */
	differingCues: Omit<DifferingCues, "used">[];
	/** The destinations set up; adding one puts it here. */
	destinations: SyncTarget[];
	/** How the destinations that are Backups stand, by destination. */
	backups: Map<number, FakeBackup>;
	/** How far restoring a library is, and how the last one went. */
	restoring: RestoreView;
	/** Destinations whose files the user asked to see, though nothing reads them on its own. */
	readOnRequest: Set<number>;
	/** The runs finished since the app started, newest first. */
	syncRuns: SyncRun[];
	/** Mounts of the drives the tutorial has ejected: they stop being listed. */
	ejectedDrives: Set<string>;
}

type SavedGrid = Pick<TrackAnalysis, "gridBpm" | "firstBeat" | "barOffset">;

/** The tags a lookup finds for a song that came in messy. */
type CleanTags = Pick<Track, "title" | "artist" | "album">;

/** The release whose picture the tutorial's cover search offers first. */
const FIRST_COVER_RELEASE = "22222222-2222-4222-8222-000000000000" as ReleaseId;

/** A song as it arrives with its tags typed by hand: lowercase, underscores, no album. */
const messy = (track: Track): Track => ({
	...track,
	title: `${track.title.toLowerCase().replaceAll(" ", "_")} (free dl)`,
	artist: track.artist.toLowerCase(),
	album: "",
	fields: { ...track.fields, artist: track.artist.toLowerCase() },
});

/** The song a Songs list sorted by artist opens with: the one the tutorial makes messy. */
function firstSongListed(tracks: readonly Track[]): Track | undefined {
	return [...tracks].sort(
		(a, b) =>
			a.artist.localeCompare(b.artist) ||
			a.album.localeCompare(b.album) ||
			a.path.localeCompare(b.path),
	)[0];
}

/** A song as it arrives from Downloads: no tags of the library's, not analysed. */
const unsorted = (track: Track): Track => ({
	...track,
	tags: [],
	analyzed: false,
	bpm: null,
	key: null,
	edited: { bpm: false, key: false, grid: false },
	syncedCount: 0,
	fileState: "here",
});

const TUTORIAL_SERVER: Pick<SyncTarget, "tailnet" | "machine"> = {
	tailnet: "tail1234.ts.net",
	machine: "studio-nas",
};

/** The Tailscale folder the tutorial's Backup goes to: the first the server lists. */
const TUTORIAL_DESTINATION: Pick<SyncTarget, "tailnet" | "machine" | "path"> = {
	...TUTORIAL_SERVER,
	path: ["Backups"],
};

/** The folder the tutorial's Remote Library is started in: the one left once the Backup has its own. */
const TUTORIAL_LIBRARY_FOLDER: Pick<SyncTarget, "tailnet" | "machine" | "path"> = {
	...TUTORIAL_SERVER,
	path: ["Music"],
};

/** A destination just added: the page asks what it is for. */
const newDestination = (
	id: number,
	spec: Pick<SyncTarget, "tailnet" | "machine" | "path">,
): SyncTarget => ({
	...spec,
	id,
	service: serviceOf(spec.tailnet, spec.machine),
	syncedTracks: 0,
	role: null,
	libraryName: null,
});

/** A finished run that sent `songs` songs, as the destination's history lists it. */
function finishedRun(id: number, target: SyncTarget, songs: number): SyncRun {
	return {
		id,
		targetId: target.id,
		tailnet: target.tailnet,
		machine: target.machine,
		path: target.path,
		startedAt: NOW - 200,
		finishedAt: NOW - 10,
		uploaded: songs,
		skipped: 0,
		failed: 0,
		deleted: 0,
		firstError: null,
		errors: [],
		batch: id,
	};
}

/** The library's songs as `on` has them: an iPhone streams all of them, and keeps a few. */
function songsOn(on: FakeDevice, copies: number): Track[] {
	const songs = buildTracks(copies);
	return on === "computer"
		? songs
		: songs.map((song) => ({
				...song,
				fileState: "streamed",
				kept: song.fileState === "streamed",
			}));
}

type Destinations = Pick<State, "destinations" | "backups">;

const NO_DESTINATIONS = (): Destinations => ({ destinations: [], backups: new Map() });

/** The songs whose removal waits; a phone has no files of its own for them. */
const removalsOn = (on: FakeDevice): FileRemoval[] =>
	on === "iphone"
		? FILE_REMOVALS.map((removal) => ({ ...removal, onThisDevice: "streamed" }))
		: FILE_REMOVALS;

/** The Remote Library and a Backup; a phone has no song files to back up. */
function destinationsFor(tracks: readonly Track[], setUp: boolean, phone: boolean): Destinations {
	if (!setUp) {
		return NO_DESTINATIONS();
	}
	const targets = buildTargets();
	return phone
		? { destinations: targets.filter((target) => target.role !== "backup"), backups: new Map() }
		: {
				destinations: targets,
				backups: new Map([
					[R2_TARGET_ID, settledBackup(tracks.filter((track) => track.syncedCount > 1))],
				]),
			};
}

/**
 * What restoring the old computer's Backup leaves, in `restored` on a computer: the Backup is
 * still the old one's, and the shared library it was in waits to be joined.
 */
function afterRestore(
	scenario: Scenario,
	on: FakeDevice,
	{ destinations, backups }: Destinations,
): Partial<State> {
	if (scenario !== "restored" || on === "iphone") {
		return {};
	}
	const backup = backups.get(R2_TARGET_ID);
	if (backup !== undefined) {
		backup.status = { kind: "claimedByAnotherDevice", deviceName: OLD_DEVICE };
		backup.canTakeOver = true;
	}
	return {
		destinations: destinations.map((target) =>
			target.role === "remoteLibrary" ? { ...target, role: null, libraryName: null } : target,
		),
		home: { kind: "none" },
		restoring: RESTORED_VIEW,
	};
}

/** What only the tutorial starts with something in. */
const outsideTutorial = (tracks: readonly Track[]) =>
	({
		tutorial: false,
		given: NOTHING_GIVEN,
		pending: [],
		found: new Map(),
		cleanTags: new Map(),
		covers: new Map(),
		grids: new Map(),
		cues: new Map(),
		differingCues: differingCues(tracks),
		syncRuns: [],
	}) satisfies Partial<State>;

function tracksFor(scenario: Scenario, on: FakeDevice): Track[] {
	const songs = songsOn(on, scenario === "large" ? LARGE_COPIES : 1);
	return scenario === "usb-gemini" ? partlyFlac(songs) : songs;
}

function createState(scenario: Scenario, tutorialStart: ChapterId, on: FakeDevice): State {
	const newerLibrary = scenario === "newer-library";
	const tutorial = scenario === "tutorial";
	const setUp = SET_UP.has(scenario);
	const phone = on === "iphone";
	const tracks = setUp ? tracksFor(scenario, on) : [];
	const library = {
		tracks,
		tags: setUp ? buildTags(tracks) : [],
		playlists: setUp ? buildPlaylists(tracks) : [],
		smart: setUp ? buildSmartPlaylists() : [],
		smartFolders: setUp ? buildSmartFolders() : NO_FOLDERS(),
		nameTemplates: [],
	};
	const destinations = destinationsFor(tracks, setUp, phone);
	return {
		device: DEVICES[on],
		drivePicked: false,
		newerLibrary,
		streamCacheUsed: setUp ? 1_830_000_000 : 0,
		streamCacheLimit: 5 * 1024 * 1024 * 1024,
		newSharedSongs: "stream",
		root: setUp && !phone ? LIBRARY_ROOT : null,
		...library,
		...pluggedIn(scenario, library),
		exportEmoji: scenario === "usb-emoji",
		settings: new Map(),
		services: new Map(),
		discogsToken: false,
		deviceName: "booth-macbook",
		libraryAuto: true,
		lastLibrarySync: { at: NOW - 140, sent: 2, received: 14, songsGone: 0, error: null },
		unsent: phone ? UNSENT_ON_PHONE : 0,
		home: setUp ? HOME_ON_NAS : { kind: "none" },
		deleteHold: DELETE_HOLD,
		libraryChanges: LIBRARY_CHANGES,
		fileRemovals: removalsOn(on),
		removedSongs: REMOVED_SONGS,
		removedTracks: new Map(),
		defaultScope: "shared",
		ignored: new Map(),
		analysis: { keyFormat: "camelot", replaceEdits: false },
		trashed: new Set(),
		ejectedDrives: new Set(),
		readOnRequest: new Set(),
		restoring: NOT_RESTORING,
		...(tutorial
			? tutorialState(tutorialStart, on)
			: { ...outsideTutorial(tracks), ...destinations }),
		...afterRestore(scenario, on, destinations),
	};
}

/** What a phone asks of the computer beside it as it starts a chapter of the tutorial. */
export const PHONE_STARTS_CHAPTER = "tutorial_phone_starts_chapter";

/** What the demo's phone asks the computer beside it for the drive it picked: there is one made-up
 * drive, and what either of them exports is on it. */
export const DRIVE_ON_THE_PHONE = "usb_drive_on_the_phone";

const TUTORIAL_TAG_NAME = "Warm-up";

const NO_FOLDERS = (): FakeSmartFolders => ({ folders: [], places: new Map() });

/**
 * What the Organise chapter leaves: one tag and one playlist holding `song`, and a smart
 * playlist that picks up the tag; nothing before it.
 */
function organisedLibrary(song: Track | undefined): Pick<State, "tags" | "playlists" | "smart"> {
	if (song === undefined) {
		return { tags: [], playlists: [], smart: [] };
	}
	const tag = buildTags([{ ...song, tags: [TUTORIAL_TAG_NAME] }]).find(
		(candidate) => candidate.name === TUTORIAL_TAG_NAME,
	);
	return {
		tags: tag === undefined ? [] : [{ ...tag, id: 1, icon: null, scope: "shared" }],
		playlists: [
			{
				playlist: {
					id: 1,
					name: "First set",
					trackCount: 1,
					scope: "shared",
					hidden: false,
					held: false,
					kept: false,
					exportName: null,
				},
				trackIds: [song.id],
			},
		],
		smart: [
			fakeSmart({
				id: 1,
				name: "",
				rules: {
					match: "all",
					rows: [{ kind: "tags", match: "all", tags: [TUTORIAL_TAG_NAME], tagOnly: [] }],
				},
				scope: "shared",
				naming: GENERATED,
			}),
		],
	};
}

/** `library` with what the Tidy the sidebar chapter starts with, and once it is done, with what it leaves. */
function tidiedLibrary(start: ChapterId, library: SortedLibrary): SortedLibrary {
	const past = CHAPTER_IDS.indexOf(start) - CHAPTER_IDS.indexOf("group");
	return past < 0 ? library : past === 0 ? sorted(library) : tidied(library);
}

/** What the Fix the grid chapter leaves: `song`'s beat 1 on the downbeat and a cue on pad A. */
function gridFixedLibrary(song: Track | undefined): Pick<State, "grids" | "cues"> {
	if (song === undefined) {
		return { grids: new Map(), cues: new Map() };
	}
	return {
		grids: new Map([[song.id, { gridBpm: song.bpm, firstBeat: 0, barOffset: 0 }]]),
		cues: new Map([[song.id, [{ slot: 0, start: 32.4, name: "", color: "", main: false }]]]),
	};
}

/** What the Back it up chapter leaves: one Backup that holds `songs`, after its first run. */
function backedUpLibrary(
	done: boolean,
	songs: readonly Track[],
): Destinations & Pick<State, "syncRuns"> {
	if (!done) {
		return { ...NO_DESTINATIONS(), syncRuns: [] };
	}
	const destination: SyncTarget = {
		...newDestination(NAS_TARGET_ID, TUTORIAL_DESTINATION),
		role: "backup",
	};
	const backup = settledBackup(songs);
	return {
		destinations: [destination],
		backups: new Map([[destination.id, backup]]),
		syncRuns: [finishedRun(1, destination, songs.length)],
	};
}

/**
 * What the Share it chapter leaves: a Remote Library started in a folder of its own, named after
 * it. Before, the device is in no library, as on a first launch.
 */
function sharedLibrary(done: boolean): { home: LibraryHome; library: SyncTarget[] } {
	if (!done) {
		return { home: { kind: "none" }, library: [] };
	}
	const name = TUTORIAL_LIBRARY_FOLDER.path.at(-1) ?? LIBRARY_NAME;
	const library: SyncTarget = {
		...newDestination(R2_TARGET_ID, TUTORIAL_LIBRARY_FOLDER),
		role: "remoteLibrary",
		libraryName: name,
	};
	return { home: { kind: "target", targetId: library.id, name }, library: [library] };
}

/**
 * What was done on a computer before a phone's first chapter: the library it streams has its songs
 * tidied and analysed, and is shared.
 */
const DONE_BEFORE_THE_PHONE: ReadonlySet<ChapterId> = new Set([
	"home",
	"import",
	"cleanUp",
	"analyse",
	"grid",
	"backUp",
	"share",
]);

/**
 * The tutorial's library as the chapters before `start` leave it: at a computer's first, the songs
 * wait in Downloads and nothing else is going on; later, the folder is chosen, the songs imported,
 * and so on, so any chapter can be started on its own. A phone streams what a computer shared.
 */
function tutorialState(start: ChapterId, on: FakeDevice): Pick<State, TutorialPart> {
	const state = computerTutorialState(start, on);
	if (on === "computer") {
		return state;
	}
	return {
		...state,
		root: null,
		tracks: state.tracks.map((track) => ({ ...track, fileState: "streamed", kept: false })),
		destinations: state.destinations.filter((target) => target.role !== "backup"),
		backups: new Map(),
		...(start === "share" ? withSongDeletedOnTheComputer(state, false) : {}),
	};
}

type TutorialPart = keyof ReturnType<typeof computerTutorialState>;

function computerTutorialState(
	start: ChapterId,
	on: FakeDevice,
): Pick<
	State,
	| "tutorial"
	| "root"
	| "tracks"
	| "pending"
	| "found"
	| "deleteHold"
	| "libraryChanges"
	| "fileRemovals"
	| "removedSongs"
	| "removedTracks"
	| "differingCues"
	| "cleanTags"
	| "covers"
	| "trashed"
	| "settings"
	| "tags"
	| "playlists"
	| "smart"
	| "smartFolders"
	| "nameTemplates"
	| "given"
	| "grids"
	| "cues"
	| "destinations"
	| "backups"
	| "home"
	| "syncRuns"
> {
	const finished = (chapter: ChapterId) =>
		CHAPTER_IDS.indexOf(chapter) < CHAPTER_IDS.indexOf(start) ||
		(on === "iphone" && DONE_BEFORE_THE_PHONE.has(chapter));
	const arrived = buildTracks(1);
	const untidy = firstSongListed(arrived);
	const cleanTags = new Map(
		untidy === undefined
			? []
			: [[untidy.id, { title: untidy.title, artist: untidy.artist, album: untidy.album }]],
	);
	// Songs come in with hand-typed tags until the clean-up chapter has fixed them.
	const downloads = finished("cleanUp")
		? arrived
		: arrived.map((track) => (track.id === untidy?.id ? messy(track) : track));
	const spareCopy = tutorialDuplicatePath(arrived);
	const analysed = (track: Track): Track =>
		finished("analyse")
			? { ...unsorted(track), analyzed: true, bpm: track.bpm, key: track.key }
			: unsorted(track);
	const gridFixed = (track: Track): Track =>
		finished("grid") && track.id === untidy?.id
			? { ...track, edited: { ...track.edited, grid: true } }
			: track;
	const backedUp = (track: Track): Track =>
		finished("backUp") ? { ...track, syncedCount: finished("share") ? 2 : 1 } : track;
	const backUp = backedUpLibrary(finished("backUp"), arrived);
	const shared = sharedLibrary(finished("share"));
	const made = organisedLibrary(finished("organise") ? untidy : undefined);
	const organised = (track: Track): Track =>
		finished("organise") && track.id === untidy?.id
			? { ...track, tags: [TUTORIAL_TAG_NAME] }
			: track;
	return {
		tutorial: true,
		root: finished("home") ? LIBRARY_ROOT : null,
		playlists: made.playlists,
		...tidiedLibrary(start, {
			tracks: finished("import")
				? downloads.map(analysed).map(gridFixed).map(organised).map(backedUp)
				: [],
			tags: made.tags,
			smart: made.smart,
			smartFolders: NO_FOLDERS(),
			nameTemplates: [],
			given: NOTHING_GIVEN,
		}),
		pending: finished("import") ? [] : downloads.map(unsorted),
		found: new Map(downloads.map((track) => [track.id, { bpm: track.bpm, key: track.key }])),
		cleanTags,
		// The messy song has no cover until the clean-up gives it one.
		covers: new Map(
			untidy === undefined ? [] : [[untidy.id, finished("cleanUp") ? FIRST_COVER_RELEASE : null]],
		),
		trashed: new Set(spareCopy !== null && finished("cleanUp") ? [spareCopy] : []),
		...gridFixedLibrary(finished("grid") ? untidy : undefined),
		...backUp,
		destinations: [...backUp.destinations, ...shared.library],
		home: shared.home,
		// The Songs view, where a list of songs can be pointed at.
		settings: new Map([["library_view", "songs"]]),
		deleteHold: null,
		libraryChanges: [],
		fileRemovals: [],
		removedSongs: [],
		removedTracks: new Map(),
		differingCues: [],
	};
}

const DELETED_ON_THE_COMPUTER = "deleted-on-the-computer";

/**
 * `library` with a song its computer deleted yesterday waiting in Recently deleted, for the phone
 * to bring back; as it is when that is there already. `here`: `library` is that computer's own.
 */
function withSongDeletedOnTheComputer(
	{ tracks, removedSongs, removedTracks }: Pick<State, "tracks" | "removedSongs" | "removedTracks">,
	here: boolean,
): Pick<State, "removedSongs" | "removedTracks"> {
	const [like] = tracks;
	const brought = [...removedTracks.keys()].includes(DELETED_ON_THE_COMPUTER);
	if (like === undefined || brought) {
		return { removedSongs, removedTracks };
	}
	const day = 24 * 60 * 60;
	const song = { title: "Second Wind", artist: "Overmono" };
	const path = `${song.artist}/Singles/${song.title}.mp3`;
	const track: Track = {
		...like,
		...song,
		id: Math.max(...tracks.map(({ id }) => id)) + 1,
		album: "",
		path: `${LIBRARY_ROOT}/${path}`,
		tags: [],
	};
	return {
		removedTracks: new Map([...removedTracks, [DELETED_ON_THE_COMPUTER, track]]),
		removedSongs: [
			...removedSongs,
			{
				...song,
				audioFp: DELETED_ON_THE_COMPUTER,
				path,
				by: "booth-macbook",
				here,
				onThisDevice: "nothing",
				at: NOW - day,
				deletion: DELETED_ON_THE_COMPUTER,
				keptUntil: NOW + 29 * day,
			},
		],
	};
}

const text = (value: unknown): string => (typeof value === "string" ? value : "");
const count = (value: unknown): number => (typeof value === "number" ? value : 0);
const numbers = (value: unknown): number[] =>
	Array.isArray(value) ? value.filter((item) => typeof item === "number") : [];
const strings = (value: unknown): string[] =>
	Array.isArray(value) ? value.filter((item) => typeof item === "string") : [];

const FIX_NOTHING = { fixed: 0, failed: [] };
const COVER_NOTHING = { ...FIX_NOTHING, previous: [] };
const PULLED_NOTHING = { pulled: 0, skipped: 0, failed: [], failedTotal: 0 };

/** The folders and files directly inside `folder`, from the paths of the library's songs. */
function listFolder(tracks: readonly Track[], folder: readonly string[]): FsEntry[] {
	const entries = new Map<string, FsEntry>();
	for (const track of tracks) {
		const rel = relOf(track);
		const inside = folder.every((part, index) => rel[index] === part);
		const name = rel[folder.length];
		if (!inside || name === undefined) {
			continue;
		}
		const isDir = rel.length > folder.length + 1;
		const known = entries.get(name);
		entries.set(name, {
			name,
			isDir,
			size: (known?.size ?? 0) + track.size,
			modified: track.addedAt,
		});
	}
	return [...entries.values()].sort(
		(a, b) => Number(b.isDir) - Number(a.isDir) || a.name.localeCompare(b.name),
	);
}

function folderSizes(tracks: readonly Track[], folder: readonly string[]): Record<string, number> {
	return Object.fromEntries(
		listFolder(tracks, folder)
			.filter((entry) => entry.isDir)
			.map((entry) => [entry.name, entry.size]),
	);
}

function libraryFolder(path: unknown): string[] {
	return text(path)
		.slice(LIBRARY_ROOT.length + 1)
		.split("/")
		.filter((part) => part !== "");
}

function smartPreview(state: State, rules: SmartRules) {
	const matches = filterByRules(state.tracks, rules, NOW);
	return {
		trackIds: matches.map((track) => track.id),
		durationMs: matches.reduce((sum, track) => sum + (track.durationMs ?? 0), 0),
		bytes: matches.reduce((sum, track) => sum + track.size, 0),
	};
}

function tagView(state: State, paths: readonly string[]) {
	const songs = state.tracks.filter((track) =>
		paths.some((path) => track.path === path || track.path.startsWith(`${path}/`)),
	);
	const fields = [
		"title",
		"artist",
		"album",
		"albumArtist",
		"genre",
		"year",
		"label",
		"bpm",
		"key",
		...songs.flatMap((track) => Object.keys(track.fields)),
	];
	const tagValueOf = (track: Track, field: string): string | null => {
		const direct: Record<string, string | null> = {
			title: track.title,
			artist: track.artist,
			album: track.album,
			bpm: track.bpm === null ? null : String(track.bpm),
			key: track.key,
		};
		return direct[field] ?? track.fields[field] ?? null;
	};
	return {
		count: songs.length,
		fields: Object.fromEntries(
			fields.map((field) => {
				const values = new Set(songs.map((track) => tagValueOf(track, field)));
				const mixed = values.size > 1;
				return [field, { value: mixed ? null : ([...values][0] ?? null), mixed }];
			}),
		),
	};
}

function tagValues(state: State, field: string) {
	const counts = new Map<string, number>();
	for (const track of state.tracks) {
		const value = track.fields[field];
		if (value !== undefined) {
			counts.set(value, (counts.get(value) ?? 0) + 1);
		}
	}
	return [...counts]
		.map(([value, uses]) => ({ value, count: uses }))
		.sort((a, b) => b.count - a.count);
}

/** Renames, merges or (with `to` null) deletes one field's values on every song holding them. */
function migrateValues(state: State, field: string, from: readonly string[], to: string | null) {
	const names = new Set(from.map((value) => value.toLowerCase()));
	let fixed = 0;
	for (const track of state.tracks) {
		const value = track.fields[field];
		if (value === undefined || !names.has(value.toLowerCase())) {
			continue;
		}
		if (to === null) {
			delete track.fields[field];
		} else {
			track.fields[field] = to;
		}
		if (field === "artist") {
			track.artist = to ?? "";
		}
		fixed += 1;
	}
	return { fixed, failed: [] };
}

function recountTags(state: State): void {
	for (const tag of state.tags) {
		tag.trackCount = state.tracks.filter((track) => trackHasTag(track, tag.name)).length;
	}
}

/**
 * The tags a song loses as it takes `name`: under each one-of tag above it, the subtags off its
 * branch (as `db::tag_tracks` does).
 */
function othersUnderOneOf(state: State, name: string): string[] {
	const lower = name.toLowerCase();
	const within = (a: string, b: string) => a === b || a.startsWith(`${b}/`);
	return state.tags
		.filter((parent) => parent.oneOf && lower.startsWith(`${parent.name.toLowerCase()}/`))
		.flatMap((parent) =>
			state.tags
				.map((t) => t.name)
				.filter((other) => {
					const o = other.toLowerCase();
					const under = o.startsWith(`${parent.name.toLowerCase()}/`);
					return under && !within(lower, o) && !within(o, lower);
				}),
		);
}

function tagTracks(
	state: State,
	name: string,
	trackIds: readonly number[],
	keepOthers = false,
): { name: string; trackId: number }[] {
	if (!state.tags.some((tag) => tag.name === name)) {
		state.tags.push({
			id: state.tags.length + 1,
			name,
			trackCount: 0,
			scope: state.defaultScope,
			hidden: false,
			held: false,
			exportName: null,
			icon: null,
			oneOf: false,
		});
	}
	const others = keepOthers ? [] : othersUnderOneOf(state, name);
	const takenOff: { name: string; trackId: number }[] = [];
	for (const track of state.tracks) {
		if (!trackIds.includes(track.id)) {
			continue;
		}
		if (!track.tags.includes(name)) {
			track.tags.push(name);
		}
		for (const other of others.filter((o) => track.tags.includes(o))) {
			takenOff.push({ name: other, trackId: track.id });
		}
		track.tags = track.tags.filter((t) => !others.includes(t));
	}
	recountTags(state);
	return takenOff;
}

function untagTrack(state: State, name: string, trackId: number): void {
	const track = state.tracks.find((candidate) => candidate.id === trackId);
	if (track) {
		track.tags = track.tags.filter((tag) => tag !== name);
	}
	recountTags(state);
}

/**
 * Renames each tag in `from`, with its subtags, to `to`, or deletes them when `to` is null, on the
 * songs, in the tag list and in what smart playlists and folders ask for. A renamed tag stays the
 * same tag, with its id and icon; a name another tag has merges it into that one.
 */
function migrateTags(state: State, from: readonly string[], to: string | null): void {
	const moved = (tag: string): string | null => {
		const old = from.find((name) => tagWithin(tag, name));
		if (old === undefined) {
			return tag;
		}
		return to === null ? null : to + tag.slice(old.length);
	};
	const allMoved = (tags: readonly string[]) => [
		...new Set(tags.map(moved).filter((tag) => tag !== null)),
	];
	for (const track of state.tracks) {
		track.tags = allMoved(track.tags);
	}
	const staying = new Set(
		state.tags.filter((tag) => moved(tag.name) === tag.name).map((tag) => tag.name.toLowerCase()),
	);
	state.tags = state.tags.flatMap((tag) => {
		const name = moved(tag.name);
		if (name === tag.name) {
			return [tag];
		}
		if (name === null || staying.has(name.toLowerCase())) {
			return [];
		}
		staying.add(name.toLowerCase());
		return [{ ...tag, name }];
	});
	state.smart = state.smart.map((smart) => {
		const rows = smart.rules.rows.map((row) =>
			row.kind === "tags"
				? { ...row, tags: allMoved(row.tags), tagOnly: allMoved(row.tagOnly) }
				: row,
		);
		return withMadeName(state, { ...smart, rules: { ...smart.rules, rows } });
	});
	state.smartFolders.folders = state.smartFolders.folders.map((folder) =>
		folder.kind.kind === "grouped"
			? { ...folder, kind: { ...folder.kind, by: allMoved(folder.kind.by) } }
			: folder,
	);
	recountTags(state);
}

/** Takes the named songs off the list of removed songs; returns how many it took. */
function settleRemovals(state: State, audioFps: unknown): number {
	const asked = Array.isArray(audioFps) ? audioFps : [];
	const before = state.fileRemovals.length;
	state.fileRemovals = state.fileRemovals.filter((removal) => !asked.includes(removal.audioFp));
	return before - state.fileRemovals.length;
}

/** Keeps the named removed songs, except a streamed one whose file the destination lost. */
function keepRemovals(state: State, audioFps: unknown): Restored {
	const asked = strings(audioFps);
	const lost = state.fileRemovals.filter(
		(removal) =>
			removal.audioFp === STREAMED_REMOVAL_WITHOUT_FILE && asked.includes(removal.audioFp),
	);
	const allowed = asked.filter((fp) => fp !== STREAMED_REMOVAL_WITHOUT_FILE);
	return { restored: settleRemovals(state, allowed), gone: lost.map((removal) => removal.title) };
}

/** Puts removed songs back, except the ones whose file is no longer kept. */
function restoreSongs(state: State, audioFps: unknown): Restored {
	const asked = strings(audioFps);
	const named = state.removedSongs.filter((song) => asked.includes(song.audioFp));
	const back = named.filter((song) => song.keptUntil !== null);
	state.removedSongs = state.removedSongs.filter((song) => !back.includes(song));
	for (const { audioFp } of back) {
		const track = state.removedTracks.get(audioFp);
		if (track !== undefined) {
			state.tracks.push(track);
			state.trashed.delete(track.path);
			state.removedTracks.delete(audioFp);
		}
	}
	return {
		restored: back.length,
		gone: named.filter((song) => !back.includes(song)).map((song) => song.title),
	};
}

/** What leaving the library (or removing its destination) does to the streamed songs. */
function settleStreamed(state: State, choice: unknown): null {
	if (choice === "remove") {
		state.tracks = state.tracks.filter((track) => track.fileState !== "streamed");
	} else if (choice === "download") {
		for (const track of state.tracks) {
			track.fileState = "here";
		}
	}
	return null;
}

/** The groups of duplicates still holding two or more copies outside the Trash. */
function untrashedDuplicates(state: State): DuplicateGroup[] {
	const groups = state.tutorial
		? buildTutorialDuplicates(state.tracks)
		: buildDuplicates(state.tracks);
	return groups
		.map((group) => ({ ...group, tracks: group.tracks.filter((t) => !state.trashed.has(t.path)) }))
		.filter((group) => group.tracks.length > 1);
}

/** Whether `path` is `folder` or inside it. */
function isWithin(path: string, folder: string): boolean {
	return path === folder || path.startsWith(`${folder}/`);
}

/** Moves the songs at or under each of `paths` into the folder `dest`, as `fs_move` does. */
function moveFiles(state: State, paths: readonly string[], dest: string) {
	for (const from of paths) {
		const to = `${dest}/${from.slice(from.lastIndexOf("/") + 1)}`;
		for (const track of state.tracks) {
			if (isWithin(track.path, from)) {
				track.path = to + track.path.slice(from.length);
			}
		}
	}
}

/** Takes the songs at or under each of `paths` out of the library, as `fs_trash` does. */
function trashFiles(state: State, paths: readonly string[]) {
	for (const path of paths) {
		state.trashed.add(path);
	}
	const gone = state.tracks.filter((track) => paths.some((path) => isWithin(track.path, path)));
	state.tracks = state.tracks.filter((track) => !gone.includes(track));
	if (state.home.kind === "none") {
		return;
	}
	for (const track of gone) {
		const audioFp = `deleted-${track.id}`;
		state.removedTracks.set(audioFp, track);
		state.removedSongs = [
			{
				audioFp,
				title: track.title,
				artist: track.artist,
				path: track.path.slice(LIBRARY_ROOT.length + 1),
				by: state.deviceName,
				here: true,
				onThisDevice: "nothing",
				at: NOW,
				deletion: `${state.deviceName}-${gone[0]?.id}`,
				keptUntil: NOW + 30 * 24 * 60 * 60 + 60,
			},
			...state.removedSongs,
		];
	}
}

function libraryCommands(state: State): Record<string, Command> {
	// Files gone missing are made up for the screens; the tutorial's library has none.
	const madeUpTroubles = () => state.tracks.length > 0 && !state.tutorial;
	const phone = state.device.songs === "streamed";
	return {
		device: () => state.device,
		unsent_changes: () => state.unsent,
		player_state: () => ({
			queue: [],
			index: 0,
			playing: false,
			position: 0,
			duration: 0,
			error: null,
			key: null,
			repeat: "off",
		}),
		player_session: () => null,
		list_tracks: () => state.tracks,
		get_library_root: () => state.root,
		newer_library: () =>
			state.newerLibrary ? { found: SCHEMA_VERSION + 1, supported: SCHEMA_VERSION } : null,
		library_status: () => ({ missing: madeUpTroubles() ? 2 : 0, graceDays: 30 }),
		list_missing: () => buildMissing(state.tracks).filter(madeUpTroubles),
		list_duplicates: () => (state.tracks.length > 0 ? untrashedDuplicates(state) : []),
		trash_duplicates: (args) => {
			const groups = (args.get("groups") ?? []) as { keep: string; trash: string[] }[];
			const paths = groups.flatMap((g) => g.trash);
			// A second numbered copy stands in for a false match, so the report's skipped list shows.
			const differs = (p: string) => p.includes(" (2)");
			for (const path of paths.filter((p) => !differs(p))) {
				state.trashed.add(path);
			}
			return {
				trashed: paths.filter((p) => !differs(p)),
				skipped: paths
					.filter(differs)
					.map((path) => ({ path, reason: "its audio differs from the copy being kept" })),
			};
		},
		list_carry_candidates: () => [],
		carry_over: () => ({ tags: 0, playlists: 0, edits: 0 }),
		scan_library: () => {
			// Whichever folder is picked, the made-up songs' paths are in this one, so Files, deleting
			// and syncing find them there.
			state.root = LIBRARY_ROOT;
			return state.tracks.length;
		},
		// Nothing here changes a file behind the app's back.
		rescan_library: () =>
			state.root === null ? null : { songs: state.tracks.length, songsChanged: false },
		reset_library: () => (state.root === null ? null : state.tracks.length),
		audit_library: () => (state.tracks.length > 0 ? buildAuditIssues(state.tracks) : []),
		audit_fix: () => FIX_NOTHING,
		playback_needs_decoding: () => false,
		local_audio_base: () => null,
		stream_prefetch: () => null,
		keep_songs: (args) => {
			const ids = numbers(args.get("trackIds"));
			for (const track of state.tracks) {
				if (ids.includes(track.id)) {
					if (phone) {
						track.kept = true;
						continue;
					}
					track.fileState = "here";
				}
			}
			return null;
		},
		stream_only: (args) => {
			const ids = numbers(args.get("trackIds"));
			const kept = (track: Track) => (phone ? track.kept : track.fileState === "here");
			const freed = state.tracks.filter((track) => ids.includes(track.id) && kept(track));
			for (const track of freed) {
				track.fileState = "streamed";
				track.kept = false;
			}
			return { streamed: freed.length, keptByPlaylist: 0, notOnDestination: 0 };
		},
		set_playlist_kept: () => null,
		stream_cache_usage: () => ({ used: state.streamCacheUsed, limit: state.streamCacheLimit }),
		set_stream_cache_limit: (args) => {
			state.streamCacheLimit = count(args.get("bytes"));
			state.streamCacheUsed = Math.min(state.streamCacheUsed, state.streamCacheLimit);
			return { used: state.streamCacheUsed, limit: state.streamCacheLimit };
		},
		empty_stream_cache: () => {
			state.streamCacheUsed = 0;
			return { used: 0, limit: state.streamCacheLimit };
		},
		new_shared_songs: () => state.newSharedSongs,
		set_new_shared_songs: (args) => {
			state.newSharedSongs = args.get("choice") === "download" ? "download" : "stream";
			return null;
		},
		stream_source: (args) => state.tracks.find((t) => t.id === args.get("trackId"))?.path ?? "",
		get_library_view: () => state.settings.get("library_view") ?? null,
		set_library_view: (args) => state.settings.set("library_view", text(args.get("view"))),
		get_panel_tabs: () => state.settings.get("panel_tabs") ?? null,
		set_panel_tabs: (args) => state.settings.set("panel_tabs", text(args.get("tabs"))),
		get_ui_setting: (args) => state.settings.get(`ui.${text(args.get("name"))}`) ?? null,
		set_ui_setting: (args) =>
			state.settings.set(`ui.${text(args.get("name"))}`, text(args.get("value"))),
		get_tag_clipboard: () => state.settings.get("tag_clipboard") ?? null,
		set_tag_clipboard: (args) =>
			state.settings.set(
				"tag_clipboard",
				args.get("json") === null ? null : text(args.get("json")),
			),
	};
}

/** A song's cues: the ones saved, else made-up ones on every other song. */
function cuesOf(state: State, trackId: number): Cue[] {
	const saved = state.cues.get(trackId);
	if (saved !== undefined) {
		return saved;
	}
	return state.tutorial || trackId % 2 === 0
		? []
		: [
				{ slot: null, start: 0.3, name: "", color: "", main: true },
				{ slot: 0, start: 32.4, name: "Intro", color: "#2bd4a0", main: false },
				{ slot: 1, start: 96.1, name: "Drop", color: "#f2545b", main: false },
				{ slot: 2, start: 160.6, name: "Break", color: "#4d9df7", main: false },
			];
}

/** `cues` after one edit, as the backend makes it. */
function withCueEdit(cues: Cue[], edit: CueEdit): Cue[] {
	if (edit.kind === "memory") {
		return [
			...cues.filter((c) => c.slot !== null),
			...edit.cues.map((c) => ({ ...c, slot: null })),
		];
	}
	const others = cues.filter((c) => c.slot !== edit.pad);
	return edit.cue ? [...others, { ...edit.cue, slot: edit.pad, main: false }] : others;
}

/** Cues this device had before it shared them, on the first songs that have made-up ones. */
const differingCues = (tracks: readonly Track[]): State["differingCues"] =>
	tracks
		.filter((track) => track.id % 2 === 1)
		.slice(0, 2)
		.map((track, n) => ({
			audioFp: `fp-${track.id}`,
			trackId: track.id,
			own: [
				{ slot: 0, start: 16.2 + n, name: "", color: "#28e214", main: false },
				{ slot: 3, start: 64.7 + n, name: "Vocal", color: "#aa72ff", main: false },
			],
		}));

function analysisCommands(state: State): Record<string, Command> {
	const trackOf = (args: Args) => state.tracks.find((track) => track.id === args.get("trackId"));
	const { grids, cues } = state;
	const analysisOf = (args: Args) => {
		const track = trackOf(args);
		const analysis = track ? buildAnalysis(track) : null;
		const grid = track ? grids.get(track.id) : undefined;
		return analysis && grid ? { ...analysis, ...grid } : analysis;
	};
	const setBeatGrid = (args: Args) => {
		const track = trackOf(args);
		if (track) {
			track.edited = { ...track.edited, grid: true };
			const bpm = args.get("gridBpm");
			grids.set(track.id, {
				gridBpm: typeof bpm === "number" ? bpm : null,
				firstBeat: count(args.get("firstBeat")),
				barOffset: count(args.get("barOffset")),
			});
		}
		return analysisOf(args);
	};
	return {
		analysis_settings: () => state.analysis,
		is_analyzing: () => false,
		set_analysis_settings: (args) => {
			state.analysis = args.get("settings") as State["analysis"];
		},
		// In the tutorial a song not analysed yet is waiting, not failed.
		analysis_failures: () =>
			state.tracks
				.filter((track) => !track.analyzed && !state.tutorial)
				.slice(0, 1)
				.map((track) => ({ path: track.path, error: "could not decode the audio" })),
		save_analysis_to_files: () => ({ written: 0, unchanged: state.tracks.length, failed: [] }),
		analyze_tracks: (args) => analyzeTracks(state, args),
		set_tempo_key: () => FIX_NOTHING,
		track_analysis: analysisOf,
		set_beat_grid: setBeatGrid,
		edit_track_cues: (args) => {
			const trackId = count(args.get("trackId"));
			const edited = (args.get("edits") as CueEdit[]).reduce(withCueEdit, cuesOf(state, trackId));
			cues.set(trackId, edited);
			return edited;
		},
		track_cues: (args) => cuesOf(state, count(args.get("trackId"))),
		list_differing_cues: () =>
			state.differingCues.map((song) => ({ ...song, used: cuesOf(state, song.trackId) })),
		choose_cues: (args) => {
			const chosen = strings(args.get("audioFps"));
			for (const song of state.differingCues.filter((s) => chosen.includes(s.audioFp))) {
				if (args.get("keep") === "own") {
					cues.set(song.trackId, song.own);
				}
			}
			state.differingCues = state.differingCues.filter((s) => !chosen.includes(s.audioFp));
			return null;
		},
		unchoose_cues: (args) => {
			for (const song of args.get("songs") as Pick<DifferingCues, "audioFp" | "own" | "used">[]) {
				const trackId = Number(song.audioFp.replace("fp-", ""));
				cues.set(trackId, song.used);
				state.differingCues.push({ audioFp: song.audioFp, trackId, own: song.own });
			}
			return null;
		},
	};
}

function playlistCommands(state: State): Record<string, Command> {
	const find = (id: unknown) => state.playlists.find((entry) => entry.playlist.id === id);
	return {
		list_playlists: () => state.playlists.map((entry) => entry.playlist),
		playlist_tracks: (args) =>
			(find(args.get("playlistId"))?.trackIds ?? []).flatMap((id) =>
				state.tracks.filter((track) => track.id === id),
			),
		create_playlist: (args) => {
			const id = Math.max(0, ...state.playlists.map((entry) => entry.playlist.id)) + 1;
			const scope = args.get("scope") === "local" ? "local" : state.defaultScope;
			state.playlists.push({
				playlist: {
					id,
					name: text(args.get("name")),
					trackCount: 0,
					scope,
					hidden: false,
					held: false,
					kept: false,
					exportName: null,
				},
				trackIds: [],
			});
			return id;
		},
		rename_playlist: (args) => {
			const entry = find(args.get("id"));
			if (entry) {
				entry.playlist.name = text(args.get("name"));
			}
		},
		delete_playlist: (args) => {
			state.playlists = state.playlists.filter((entry) => entry.playlist.id !== args.get("id"));
		},
		add_to_playlist: (args) => {
			const entry = find(args.get("playlistId"));
			if (entry) {
				entry.trackIds.push(...numbers(args.get("trackIds")));
				entry.playlist.trackCount = entry.trackIds.length;
			}
		},
		playlists_holding: (args) => {
			const songs = numbers(args.get("trackIds"));
			return state.playlists
				.filter((entry) => songs.length > 0 && songs.every((id) => entry.trackIds.includes(id)))
				.map((entry) => entry.playlist.id);
		},
		move_in_playlist: (args) => {
			const entry = find(args.get("playlistId"));
			if (entry) {
				const after = args.get("after");
				entry.trackIds = movedAfter(
					entry.trackIds,
					numbers(args.get("trackIds")),
					typeof after === "number" ? after : null,
				);
			}
		},
		remove_from_playlist: (args) => {
			const entry = find(args.get("playlistId"));
			if (entry) {
				entry.trackIds = entry.trackIds.filter((id) => id !== args.get("trackId"));
				entry.playlist.trackCount = entry.trackIds.length;
			}
		},
		smart_playlists: () => state.smart,
		smart_playlist_save: (args) => {
			const saved = args.get("playlist") as SmartSave;
			const id = saved.id === 0 ? Math.max(0, ...state.smart.map((s) => s.id)) + 1 : saved.id;
			const sharing = state.smart.find((smart) => smart.id === id);
			const listing = withMadeName(state, {
				scope: state.defaultScope,
				hidden: false,
				held: false,
				exportName: null,
				...sharing,
				...saved,
				nameParts: [],
				id,
			});
			state.smart = [...state.smart.filter((smart) => smart.id !== id), listing];
			if (saved.id === 0) {
				placeLast(state, id);
			}
			return listing;
		},
		name_templates: () => state.nameTemplates,
		set_name_templates: (args) => {
			state.nameTemplates = args.get("templates") as NameTemplate[];
			state.smart = state.smart.map((smart) => withMadeName(state, smart));
		},
		export_emoji: () => state.exportEmoji,
		set_export_emoji: (args) => {
			state.exportEmoji = args.get("on") === true;
		},
		smart_playlist_delete: (args) => {
			state.smart = state.smart.filter((smart) => smart.id !== args.get("id"));
		},
		smart_tree: (args) => smartTreeOf(state, tagOrderArg(args)),
		smart_folder_create: (args) =>
			createSmartFolder(
				state,
				smartFolderNameSchema.parse(args.get("name")),
				smartFolderIdSchema.nullable().parse(args.get("parent") ?? null),
				smartFolderKindSchema.parse(args.get("kind")),
			),
		smart_folder_rename: (args) => {
			const name = smartFolderNameSchema.parse(args.get("name"));
			renameSmartFolder(state, smartFolderIdSchema.parse(args.get("id")), name);
		},
		smart_folder_set_group_by: (args) => {
			const by = strings(args.get("by"));
			setSmartFolderGroupBy(state, smartFolderIdSchema.parse(args.get("id")), by);
		},
		smart_folder_share_preview: (args) => ({
			name: folderOf(state, smartFolderIdSchema.parse(args.get("id"))).name,
			songs: 0,
			localTags: [],
		}),
		smart_folder_share: (args) => {
			setSmartFolderScope(state, smartFolderIdSchema.parse(args.get("id")), "shared");
		},
		smart_folder_private_preview: (args) => ({
			name: folderOf(state, smartFolderIdSchema.parse(args.get("id"))).name,
			usedBy: [],
			movesOut: [],
		}),
		smart_folder_make_private: (args) => {
			setSmartFolderScope(state, smartFolderIdSchema.parse(args.get("id")), "local");
		},
		smart_folder_delete: (args) => {
			deleteSmartFolder(state, smartFolderIdSchema.parse(args.get("id")));
		},
		smart_item_move: (args) => {
			const parent = smartFolderIdSchema.nullable().parse(args.get("parent") ?? null);
			moveSmartItem(state, args.get("item") as SmartItem, parent, args.get("place") as SmartPlace);
		},
		smart_playlist_preview: (args) => smartPreview(state, args.get("rules") as SmartRules),
		smart_local_tags: () => [],
	};
}

const LOOKUP_OFF = "Tag lookup is off. Turn it on in Settings to search MusicBrainz.";

/** Made-up pressings of the album at `paths`, to choose a cover from. */
function coverSearch(state: State, paths: string[]) {
	if (state.services.get("lookup") !== "on") {
		throw new Error(LOOKUP_OFF);
	}
	const track = state.tracks.find((t) =>
		paths.some((p) => t.path === p || t.path.startsWith(`${p}/`)),
	);
	const pressings = [
		[2017, "GB", "Vinyl"],
		[2017, "DE", "CD"],
		[2018, "US", "Digital Media"],
		[2021, "JP", "CD"],
		[2023, null, "Vinyl"],
		[null, "FR", null],
	] as const;
	return {
		album: track?.album ?? "",
		artist: track?.artist ?? "",
		options: pressings.map(([year, country, format], index) => ({
			// Every other pressing is one Discogs knows, when a token is saved.
			release:
				state.discogsToken && index % 2 === 1
					? `discogs-${27651 + index}`
					: `22222222-2222-4222-8222-${String(index).padStart(12, "0")}`,
			title: track?.album ?? "",
			artist: track?.artist ?? "",
			year,
			country,
			format,
		})),
	};
}

/** The songs at or under any of `paths`. */
function songsUnder(state: State, paths: readonly string[]): Track[] {
	return state.tracks.filter((track) => paths.some((path) => isWithin(track.path, path)));
}

/** Writes each item's edits (field to value, empty clears) to the songs under its paths. */
function writeTags(state: State, items: readonly { paths: string[]; edits: unknown }[]) {
	let fixed = 0;
	for (const { paths, edits } of items) {
		const wanted = Object.entries((edits ?? {}) as Record<string, string>);
		for (const track of songsUnder(state, paths)) {
			for (const [field, value] of wanted) {
				writeTagField(track, field, value);
			}
			fixed += 1;
		}
	}
	return { fixed, failed: [] };
}

/** Sets one tag of `track`: the fields the list shows directly, any other in `fields`. */
function writeTagField(track: Track, field: string, value: string) {
	if (field === "title" || field === "artist" || field === "album") {
		track[field] = value;
	}
	if (value === "") {
		delete track.fields[field];
	} else {
		track.fields[field] = value;
	}
}

/** Sets `release`'s front cover on the songs under `paths`, as `tags_lookup_cover` does. */
function setLookedUpCover(state: State, paths: readonly string[], release: ReleaseId) {
	const songs = songsUnder(state, paths);
	for (const track of songs) {
		state.covers.set(track.id, release);
	}
	return { ...COVER_NOTHING, fixed: songs.length };
}

/**
 * A made-up lookup: every song gets an outcome, cycling through a sure match, an unsure one with
 * a second candidate, and no match, so the review shows each kind.
 */
/** What writing `edits` would change in each song under `paths`, from the fake library's fields. */
function previewTags(state: State, paths: string[], edits: unknown) {
	const wanted = Object.entries((edits ?? {}) as Record<string, string>);
	const songs = state.tracks.filter((t) =>
		paths.some((p) => t.path === p || t.path.startsWith(`${p}/`)),
	);
	const files = songs
		.map((track) => {
			const fields = track as unknown as Record<string, unknown>;
			const changes = wanted
				.map(([field, to]) => {
					const now = fields[field];
					const from = now === null || now === undefined ? null : String(now);
					return { field, from, to: to === "" ? null : to };
				})
				.filter((c) => c.from !== c.to);
			return { path: track.path, changes };
		})
		.filter((f) => f.changes.length > 0);
	return { total: songs.length, files };
}

/** A sure match for a song that came in messy: its title, artist and album put right. */
function messySongOutcome(track: Track, clean: CleanTags) {
	const release = "11111111-1111-4111-8111-000000000100";
	const differing = (["title", "artist", "album"] as const).filter(
		(field) => track[field] !== clean[field],
	);
	return {
		path: track.path,
		hasCover: false,
		outcome: {
			kind: "matched",
			candidates: [
				{
					recording: "00000000-0000-4000-8000-000000000100",
					release,
					cover: null,
					confidence: 100,
					likely: true,
					fields: { ...clean, label: "Night Shift Records" },
					changes: differing.map((field) => ({
						field,
						from: track[field] === "" ? null : track[field],
						to: clean[field],
					})),
				},
			],
		},
	};
}

function lookupSongs(state: State, paths: string[]) {
	if (state.services.get("lookup") !== "on") {
		throw new Error(LOOKUP_OFF);
	}
	const songs = state.tracks.filter((t) =>
		paths.some((p) => t.path === p || t.path.startsWith(`${p}/`)),
	);
	return songs.map((track, index) => {
		const clean = state.cleanTags.get(track.id);
		if (clean !== undefined && track.album === "") {
			return messySongOutcome(track, clean);
		}
		const release = (confidence: number) =>
			`11111111-1111-4111-8111-${String(confidence).padStart(12, "0")}`;
		const candidate = (confidence: number, likely: boolean, album: string) => ({
			recording: `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`,
			release: release(confidence),
			cover: likely ? release(confidence) : null,
			confidence,
			likely,
			fields: { title: track.title, artist: track.artist, album, label: "Night Shift Records" },
			changes: [
				...(album === track.album ? [] : [{ field: "album", from: track.album, to: album }]),
				{ field: "label", from: null, to: "Night Shift Records" },
				{ field: "track", from: null, to: String(index + 1) },
				{ field: "isrc", from: null, to: `GBXYZ26${String(index).padStart(5, "0")}` },
			],
		});
		const outcomes = [
			{ kind: "matched", candidates: [candidate(100, true, track.album)] },
			{
				kind: "matched",
				candidates: [
					candidate(78, false, `${track.album} (Deluxe)`),
					candidate(71, false, "Late Night Selections"),
				],
			},
			{ kind: "noMatch" },
		];
		// Every other song has a cover already, so the review shows both kinds of cover offer.
		return {
			path: track.path,
			hasCover: index % 2 === 1,
			outcome: outcomes[index % outcomes.length],
		};
	});
}

function tagCommands(state: State): Record<string, Command> {
	return {
		list_tags: () => state.tags,
		set_item_hidden: (args) => {
			const id = count(args.get("id"));
			const hidden = args.get("hidden") === true;
			const byKind: Record<ItemKind, { id: number; hidden?: boolean | undefined }[]> = {
				tag: state.tags,
				playlist: state.playlists.map((entry) => entry.playlist),
				smart_playlist: state.smart,
			};
			const items = byKind[text(args.get("kind")) as ItemKind] ?? [];
			for (const item of items.filter((candidate) => candidate.id === id)) {
				item.hidden = hidden;
			}
		},
		set_tag_icon: (args) => {
			const tag = state.tags.find((candidate) => candidate.id === count(args.get("id")));
			if (tag) {
				tag.icon = tagIconSchema.nullable().parse(args.get("icon") ?? null);
			}
		},
		set_export_name: (args) => {
			const id = count(args.get("id"));
			const name = args.get("name");
			const byKind: Record<ItemKind, { id: number; exportName: string | null }[]> = {
				tag: state.tags,
				playlist: state.playlists.map((entry) => entry.playlist),
				smart_playlist: state.smart,
			};
			const items = byKind[text(args.get("kind")) as ItemKind] ?? [];
			for (const item of items.filter((candidate) => candidate.id === id)) {
				item.exportName = typeof name === "string" ? name : null;
			}
		},
		create_tag: (args) => tagTracks(state, text(args.get("name")), []),
		tag_tracks: (args) =>
			tagTracks(
				state,
				text(args.get("name")),
				numbers(args.get("trackIds")),
				args.get("keepOthers") === true,
			),
		set_tag_one_of: (args) => {
			const tag = state.tags.find((candidate) => candidate.id === count(args.get("id")));
			if (tag) {
				tag.oneOf = args.get("on") === true;
			}
		},
		untag_track: (args) => untagTrack(state, text(args.get("name")), count(args.get("trackId"))),
		migrate_library_tags: (args) => {
			const to = args.get("to");
			migrateTags(state, strings(args.get("from")), typeof to === "string" ? to : null);
		},
		delete_tag: (args) => {
			state.tags = state.tags.filter((tag) => tag.id !== args.get("id"));
		},
		default_scope: () => state.defaultScope,
		set_default_scope: (args) => {
			state.defaultScope = args.get("scope") === "local" ? "local" : "shared";
		},
		tags_read: (args) => tagView(state, strings(args.get("paths"))),
		tags_write: (args) =>
			writeTags(state, [{ paths: strings(args.get("paths")), edits: args.get("edits") }]),
		tags_write_many: (args) =>
			writeTags(
				state,
				((args.get("items") ?? []) as { path: string; edits: unknown }[]).map((item) => ({
					paths: [item.path],
					edits: item.edits,
				})),
			),
		tags_set_cover: () => COVER_NOTHING,
		tags_restore_covers: () => FIX_NOTHING,
		tags_preview: (args) => previewTags(state, strings(args.get("paths")), args.get("edits")),
		tags_lookup: (args) => lookupSongs(state, strings(args.get("paths"))),
		cancel_tag_lookup: () => undefined,
		discogs_token_saved: () => state.discogsToken,
		discogs_token_save: (args) => {
			if (!/^[A-Za-z0-9]+$/.test(String(args.get("token")).trim())) {
				throw new Error("a Discogs token is letters and numbers only");
			}
			state.discogsToken = true;
		},
		discogs_token_forget: () => {
			state.discogsToken = false;
		},
		tags_lookup_cover: (args) =>
			setLookedUpCover(state, strings(args.get("paths")), text(args.get("release")) as ReleaseId),
		cover_search: (args) => coverSearch(state, strings(args.get("paths"))),
		tag_values: (args) => tagValues(state, text(args.get("field"))),
		tag_values_migrate: (args) => {
			const to = args.get("to");
			return migrateValues(
				state,
				text(args.get("field")),
				strings(args.get("from")),
				typeof to === "string" ? to : null,
			);
		},
		share_preview: () => ({ name: "Closing Tracks", songs: 9, localTags: [] }),
		private_preview: () => ({ name: "Peak Time", usedBy: ["Peak, no vocals"], movesOut: [] }),
		list_clashes: () => (state.tracks.length > 0 && !state.tutorial ? CLASHES : []),
		clash_combine_preview: () => ({ sharesLocal: false, songs: 31, name: "Peak Time" }),
		// The tutorial's library has had no tag or playlist deleted.
		list_recently_deleted: () =>
			state.tracks.length > 0 && !state.tutorial ? RECENTLY_DELETED : [],
	};
}

const JELLYFIN_USER = { id: "user-1", name: "booth" };
const JELLYFIN_LIBRARY = { id: "library-1", name: "Music" };
const JELLYFIN_SUMMARY = {
	created: 1,
	updated: 2,
	renamed: 0,
	reshared: 0,
	removed: 0,
	waiting: 0,
	failed: [],
};

function jellyfinCommands(state: State): Record<string, Command> {
	const settings = {
		url: "http://studio-nas:8096",
		serverName: "Studio Jellyfin",
		user: JELLYFIN_USER,
		library: JELLYFIN_LIBRARY,
		visibility: { kind: "onlyMe" },
	};
	const selectionOf = (args: Args) =>
		state.selections.get(`jellyfin:${count(args.get("targetId"))}`) ?? DEFAULT_SELECTION;
	return {
		jellyfin_settings: (args) => (args.get("targetId") === NAS_TARGET_ID ? settings : null),
		jellyfin_probe: () => ({
			name: "Studio Jellyfin",
			version: "10.10.3",
			users: [JELLYFIN_USER, { id: "user-2", name: "guest" }],
			libraries: [{ ...JELLYFIN_LIBRARY, locations: ["/media/Music/DJ Library"] }],
		}),
		jellyfin_save: () => settings,
		jellyfin_check_songs: () => ({
			synced: 108,
			found: 104,
			missing: 4,
			ambiguous: 0,
			examples: ["Sable Ferro/Iron Garden/03 Low Static.mp3"],
		}),
		jellyfin_destinations: () =>
			state.tracks.length === 0
				? []
				: [
						{
							targetId: NAS_TARGET_ID,
							serverName: "Studio Jellyfin",
							selection: selectionOf(new Map([["targetId", NAS_TARGET_ID]])),
							lastPush: { at: NOW - DAY, summary: JELLYFIN_SUMMARY },
						},
					],
		jellyfin_set_selection: (args) => {
			const selection = args.get("selection") as ExportSelection;
			state.selections.set(`jellyfin:${count(args.get("targetId"))}`, selection);
			return selection;
		},
		jellyfin_plan: () => [
			{
				key: "playlist:1",
				name: "Friday Warm-up",
				action: "update",
				oldName: null,
				adopted: false,
				songs: 18,
				added: 2,
				removed: 1,
				leftOut: 0,
			},
			{
				key: "playlist:2",
				name: "Peak Time",
				action: "unchanged",
				oldName: null,
				adopted: false,
				songs: 24,
				added: 0,
				removed: 0,
				leftOut: 1,
			},
			{
				key: "smart:1",
				name: "New This Month",
				action: "create",
				oldName: null,
				adopted: false,
				songs: 11,
				added: 11,
				removed: 0,
				leftOut: 0,
			},
		],
		jellyfin_push: () => JELLYFIN_SUMMARY,
		jellyfin_server_playlists: () => [
			{ id: "jf-1", name: "Friday Warm-up", songs: 17 },
			{ id: "jf-2", name: "Peak Time", songs: 24 },
		],
	};
}

/** How many Backups hold the song: the rest of its count is the Remote Library. */
const onBackups = (state: State, track: Track): number =>
	[...state.backups.values()].filter((backup) => backup.songs.has(track.id)).length;

/** The songs as the Remote Library alone has them. */
const withoutBackups = (state: State): Track[] =>
	state.tracks.map((track) => ({
		...track,
		syncedCount: track.syncedCount - onBackups(state, track),
	}));

/** The destinations, each with as many songs as it holds. */
function destinationsOf(state: State): SyncTarget[] {
	const inRemoteLibrary = withoutBackups(state).filter((track) => track.syncedCount > 0).length;
	return state.destinations.map((destination) => ({
		...destination,
		syncedTracks:
			destination.role === "remoteLibrary"
				? inRemoteLibrary
				: (state.backups.get(destination.id)?.songs.size ?? 0),
	}));
}

/** Adds one of the made-up destinations if it is not there, and answers with its id. */
function addMadeUpTarget(state: State, id: number): number {
	const target = buildTargets().find((candidate) => candidate.id === id);
	if (target && !state.destinations.some((destination) => destination.id === id)) {
		state.destinations.push(newDestination(id, target));
	}
	return id;
}

/** Gives a destination what it is for. */
function setRole(
	state: State,
	targetId: number,
	role: TargetRole,
	libraryName: string | null = null,
): void {
	state.destinations = state.destinations.map((destination) =>
		destination.id === targetId ? { ...destination, role, libraryName } : destination,
	);
}

function forgetDestination(state: State, targetId: number): void {
	state.destinations = state.destinations.filter((destination) => destination.id !== targetId);
	const held = state.backups.get(targetId)?.songs;
	for (const track of state.tracks) {
		if (held?.has(track.id)) {
			track.syncedCount -= 1;
		}
	}
	state.backups.delete(targetId);
}

/** What joining brings to a phone that had nothing: the shared library's songs and lists. */
function receiveLibrary(state: State): void {
	if (state.device.songs === "folder" || state.tracks.length > 0) {
		return;
	}
	state.tracks = songsOn("iphone", 1);
	state.tags = buildTags(state.tracks);
	state.playlists = buildPlaylists(state.tracks);
	state.smart = buildSmartPlaylists();
	state.smartFolders = buildSmartFolders();
}

/**
 * The share of the made-up server with nothing in it, to start a library or a Backup in; the rest
 * of the server stands for the folder Booth Library is in.
 */
const EMPTY_SHARE = "Backups";

const pickedPath = (args: Args): string[] =>
	strings(((args.get("target") ?? {}) as Partial<Pick<SyncTarget, "path">>).path);

/** The library in a folder, as the dialogs that join or start one find it. */
function inspectLibrary(state: State, targetId: number) {
	const me = { name: state.deviceName, lastSeen: NOW - 420, mine: true };
	// The tutorial's server holds no library until one is started there.
	if (!state.tutorial && (targetId === NAS_TARGET_ID || targetId === R2_TARGET_ID)) {
		return {
			libraryId: "library-booth",
			name: LIBRARY_NAME,
			createdAt: NOW - 200 * DAY,
			members: [me, { name: "studio-mac", lastSeen: NOW - 2 * DAY, mine: false }],
			lastChange: NOW - 2 * DAY,
		};
	}
	return state.home.kind === "target" && state.home.targetId === targetId
		? {
				libraryId: "library-started-here",
				name: state.home.name,
				createdAt: NOW,
				members: [me],
				lastChange: NOW,
			}
		: null;
}

/** Adds the Tailscale folder the user picked, and answers with its id. */
function addPickedTarget(state: State, args: Args): number {
	const picked = (args.get("target") ?? {}) as Partial<
		Pick<SyncTarget, "tailnet" | "machine" | "path">
	>;
	const id = Math.max(0, ...state.destinations.map((destination) => destination.id)) + 1;
	state.destinations.push(
		newDestination(id, {
			tailnet: picked.tailnet ?? TUTORIAL_DESTINATION.tailnet,
			machine: picked.machine ?? TUTORIAL_DESTINATION.machine,
			path: picked.path ?? TUTORIAL_DESTINATION.path,
		}),
	);
	return id;
}

/** Every song a finished tutorial run sent, as the run's file list shows them. */
function tutorialRunFiles(state: State, runId: number): RunFile[] {
	if (!state.syncRuns.some((run) => run.id === runId)) {
		return [];
	}
	return state.tracks
		.filter((track) => track.syncedCount > 0)
		.map((track, n) => ({
			n,
			kind: "upload",
			path: relOf(track).join("/"),
			from: null,
			size: track.size,
			error: null,
		}));
}

/** The shared library's edit history: the tutorial's own work, or the made-up one. */
function editsOf(state: State): EditHistoryEntry[] {
	if (!state.tutorial) {
		return buildEditHistory(state.tracks);
	}
	// Edits are kept only in a shared library, as `libsync::write::active` has it.
	if (state.home.kind === "none") {
		return [];
	}
	const tagsBeforeFix = new Map<number, Pick<Track, "title" | "artist" | "album">>();
	for (const id of state.cleanTags.keys()) {
		const track = state.tracks.find((candidate) => candidate.id === id);
		if (track !== undefined && track.album !== "") {
			const { title, artist, album } = messy(track);
			tagsBeforeFix.set(id, { title, artist, album });
		}
	}
	return buildTutorialEditHistory({
		tracks: state.tracks,
		tags: state.tags.filter(({ id }) => !state.given.tags.has(id)),
		playlists: state.playlists,
		smart: state.smart.filter(({ id }) => id !== state.given.smart),
		tagsBeforeFix,
		firstBeats: new Map([...state.grids].map(([id, grid]) => [id, grid.firstBeat])),
	});
}

/** The run a Backup makes now, noted in its destination's history once it ends; null for others. */
function backupWorkOf(state: State, targetId: number): BackupWork | null {
	const target = state.destinations.find((candidate) => candidate.id === targetId);
	const backup = state.backups.get(targetId);
	if (target === undefined || backup === undefined) {
		return null;
	}
	const work = backupWork(targetId, backup, state.tracks, (track) => relOf(track).join("/"));
	return {
		...work,
		finish: () => {
			const run = work.finish();
			if (run.uploaded > 0) {
				state.syncRuns.unshift({
					...finishedRun(1000 + state.syncRuns.length, target, run.uploaded),
					startedAt: run.startedAt,
					finishedAt: run.finishedAt,
				});
			}
			return run;
		},
	};
}

function backupCommands(state: State): Record<string, Command> {
	return {
		backup_views: () =>
			state.destinations.flatMap((target) => {
				const backup = state.backups.get(target.id);
				return backup === undefined ? [] : [viewOf(target, backup, state.tracks)];
			}),
		// The page's driver runs the Backup once these have answered (`createBackupDriver`).
		backup_now: () => null,
		backup_allow_removals: (args) => {
			const status = state.backups.get(count(args.get("targetId")))?.status;
			return status?.kind === "held" ? status.removals : 0;
		},
		backup_allow_replacing: (args) => {
			const status = state.backups.get(count(args.get("targetId")))?.status;
			return status?.kind === "held" ? status.differing : 0;
		},
		choose_backup: (args) => {
			const id = count(args.get("targetId"));
			setRole(state, id, "backup");
			state.backups.set(id, newBackup());
		},
	};
}

/** The songs a restore brings: the library's own, or on a new computer those of the old one. */
const songsToRestore = (state: State): readonly Track[] =>
	state.tracks.length > 0 ? state.tracks : buildTracks(1);

function restoreCommands(state: State): Record<string, Command> {
	const targetOf = (args: Args) => {
		const id = count(args.get("targetId"));
		return state.destinations.find((target) => target.id === id);
	};
	return {
		restore_view: () => state.restoring,
		restore_contents: (args) => {
			const target = targetOf(args);
			const own = state.backups.get(target?.id ?? -1)?.canTakeOver === false;
			return target === undefined
				? { owner: { kind: "unknown" }, copies: [], aside: [] }
				: contentsOf(
						target,
						own ? { kind: "thisDevice" } : { kind: "anotherDevice", deviceName: OLD_DEVICE },
						songsToRestore(state),
					);
		},
		// The page's driver takes a library from here (`createRestoreDriver`).
		start_restore: (args) => {
			// `startRestore` sends nothing else.
			const what = args.get("what") as Restore;
			if (what.kind === "song") {
				return { kind: "songBack", replaced: what.path.length % 2 === 1 };
			}
			const { targetId, copy, root } = what;
			state.restoring = {
				...state.restoring,
				state: { kind: "listing" },
				restore: { targetId, copy, root },
			};
			return { kind: "library" };
		},
		retry_restore: () => null,
		stop_restore: () => {
			state.restoring = { ...state.restoring, state: { kind: "none" }, restore: null };
		},
		dismiss_restored: () => {
			state.restoring = { ...state.restoring, restored: null };
		},
		take_over_backup: (args) => {
			const backup = state.backups.get(count(args.get("targetId")));
			if (backup !== undefined) {
				backup.canTakeOver = false;
				backup.status = { kind: "upToDate" };
			}
		},
	};
}

function syncCommands(state: State): Record<string, Command> {
	const targets = () => destinationsOf(state);
	/** The destinations a background read looks at: not the Backups, until the user asks. */
	const readTargets = () =>
		targets().filter(
			(target) => target.role === "remoteLibrary" || state.readOnRequest.has(target.id),
		);
	/** Outside the shared library no file syncs on its own, so none says what becomes of it. */
	const handled = <T extends { handling: Handling | null }>(file: T): T =>
		state.home.kind === "none" ? { ...file, handling: null } : file;
	const changesFor = (target: SyncTarget, busy: boolean): SyncAction[] => {
		// The tutorial's server starts empty, so a folder nothing uses yet lacks every song.
		if (state.tutorial && target.role === null) {
			return buildFirstUploads(state.tracks);
		}
		return busy && state.tracks.length > 0 ? buildNasActions(withoutBackups(state)) : [];
	};
	const scanOf = (targetId: unknown) => {
		const target = readTargets().find((candidate) => candidate.id === targetId);
		if (!target) {
			return null;
		}
		const busy = targetId === NAS_TARGET_ID && !state.tutorial;
		const rules = state.ignored.get(target.id) ?? [];
		const covers = (rule: IgnoreRule, rel: readonly string[]) => {
			const own = rule.rel.join("/").toLowerCase();
			const path = rel.join("/").toLowerCase();
			return rule.scope === "file" ? path === own : path.startsWith(`${own}/`);
		};
		const hidden = (rel: readonly string[]) => rules.some((rule) => covers(rule, rel));
		const allActions = changesFor(target, busy).map(handled);
		const actions = allActions.filter((a) => !(a.kind === "delete" && hidden(a.rel)));
		const allMissing = state.tutorial ? [] : NAS_ONLY.map(handled);
		const missing = allMissing.filter((m) => !hidden(m.rel));
		const hiddenPaths = new Set(
			[
				...allMissing.map((m) => m.rel),
				...allActions.filter((a) => a.kind === "delete").map((a) => a.rel),
			]
				.filter(hidden)
				.map((rel) => rel.join("/")),
		);
		const ignored = rules.map((rule) => ({
			...rule,
			files: [...hiddenPaths].filter((path) => covers(rule, path.split("/"))).length,
		}));
		return {
			targetId,
			planId: `plan-${String(targetId)}`,
			scannedAt: NOW - 420,
			plan: {
				targetId,
				name: [target.machine, ...target.path].join(" / "),
				error: null,
				actions,
				held: busy
					? [{ rel: ["Kaito Brandt", "Signal Loss", "notes.txt"], reason: "Not an audio file" }]
					: [],
				inSync: target.syncedTracks,
				remoteTotal: target.syncedTracks + missing.length,
				unchecked: 0,
				folders: listFolder(state.tracks, []).map((entry) => ({ rel: [entry.name], files: 0 })),
			},
			pull: { total: target.syncedTracks + missing.length, missing, error: null },
			ignored,
		};
	};
	const ruleKey = (rule: IgnoreRule) => `${rule.scope}:${rule.rel.join("/")}`;
	const rulesOf = (value: unknown): IgnoreRule[] =>
		Array.isArray(value)
			? value.flatMap((item) =>
					item && typeof item === "object" && "rel" in item && "scope" in item
						? [
								{
									rel: strings(item.rel),
									scope: item.scope === "folder" ? "folder" : "file",
								} as const,
							]
						: [],
				)
			: [];
	return {
		list_sync_targets: targets,
		add_sync_target: (args) =>
			state.tutorial || pickedPath(args)[0] === EMPTY_SHARE
				? addPickedTarget(state, args)
				: addMadeUpTarget(state, NAS_TARGET_ID),
		add_r2_target: () => addMadeUpTarget(state, R2_TARGET_ID),
		sync_history: () =>
			state.tutorial || state.tracks.length === 0
				? state.syncRuns
				: [...state.syncRuns, ...buildSyncHistory()],
		sync_run_files: (args) =>
			state.tutorial
				? tutorialRunFiles(state, count(args.get("runId")))
				: buildRunFiles(count(args.get("runId"))),
		edit_history: (args) => {
			const query = (args.get("query") ?? {}) as Partial<EditHistoryQuery>;
			const limit = query.limit ?? 200;
			return editsOf(state)
				.filter((e) => query.trackId === undefined || e.song?.trackId === query.trackId)
				.filter((e) => query.device === undefined || e.device.id === query.device)
				.filter((e) => query.batch === undefined || e.batch === query.batch)
				.filter((e) => !query.kinds?.length || query.kinds.includes(e.kind))
				.filter((e) => query.before === undefined || e.n < query.before)
				.slice(0, limit);
		},
		edit_history_devices: () => {
			const all = editsOf(state);
			const devices = new Map<string, HistoryDeviceEdits>();
			for (const e of all) {
				const known = devices.get(e.device.id);
				devices.set(e.device.id, {
					device: e.device,
					edits: (known?.edits ?? 0) + 1,
					lastAt: Math.max(known?.lastAt ?? 0, e.at),
				});
			}
			return [...devices.values()].sort((a, b) => b.edits - a.edits);
		},
		// The tutorial has exported nothing to a rekordbox file, so its history of those is empty.
		activity_history: (args) =>
			state.tracks.length > 0 && !(state.tutorial && args.get("source") === "rekordbox")
				? buildActivity(text(args.get("source")))
				: [],
		sync_scans: () => ({
			scans: readTargets().map((target) => {
				const scan = scanOf(target.id);
				return {
					targetId: target.id,
					planId: `plan-${target.id}`,
					scannedAt: NOW - 420,
					error: null,
					toPull: scan?.pull.missing.length ?? 0,
					toPush: scan?.plan.actions.length ?? 0,
					needsYou:
						target.id === NAS_TARGET_ID && state.home.kind !== "none" && !state.tutorial
							? (scan?.plan.actions.filter((a) => a.handling?.how === "needsYou").length ?? 0)
							: null,
				};
			}),
			queued: [],
			scanning: null,
		}),
		sync_scan: (args) => scanOf(args.get("targetId")),
		sync_rescan: (args) => {
			for (const id of numbers(args.get("targetIds"))) {
				state.readOnRequest.add(id);
			}
		},
		sync_ignore: (args) => {
			const id = count(args.get("targetId"));
			const now = state.ignored.get(id) ?? [];
			const known = new Set(now.map(ruleKey));
			state.ignored.set(id, [
				...now,
				...rulesOf(args.get("rules")).filter((r) => !known.has(ruleKey(r))),
			]);
			return null;
		},
		sync_unignore: (args) => {
			const id = count(args.get("targetId"));
			const gone = new Set(rulesOf(args.get("rules")).map(ruleKey));
			state.ignored.set(
				id,
				(state.ignored.get(id) ?? []).filter((r) => !gone.has(ruleKey(r))),
			);
			return null;
		},
		sync_apply: () => [],
		remote_verify: () => [],
		remote_pull: () => PULLED_NOTHING,
		remote_download: () => PULLED_NOTHING,
		remote_upload: () => PULLED_NOTHING,
		remote_move: () => 0,
		remote_list: (args) =>
			listFolder(
				state.tracks.filter((track) => track.syncedCount > 0),
				strings(args.get("rel")),
			),
		remote_dir_sizes: (args) =>
			folderSizes(
				state.tracks.filter((track) => track.syncedCount > 0),
				strings(args.get("rel")),
			),
		libsync_run: () => [],
		libsync_inspect: (args) => inspectLibrary(state, count(args.get("targetId"))),
		libsync_join: (args) => {
			const targetId = count(args.get("targetId"));
			const target = state.destinations.find((destination) => destination.id === targetId);
			// A library started here is named after its folder.
			const started = args.get("choice") === "start";
			const name = started ? (target?.path.at(-1) ?? LIBRARY_NAME) : LIBRARY_NAME;
			if (started) {
				// Nobody else is in it yet, so nothing came from another device.
				Object.assign(state, { deleteHold: null, fileRemovals: [], libraryChanges: [] });
			}
			state.home = { kind: "target", targetId, name };
			setRole(state, targetId, "remoteLibrary", name);
			receiveLibrary(state);
			return {
				targetId,
				name,
				sent: 0,
				received: 0,
				unreadable: 0,
				held: 0,
				clockWrong: false,
				newDeviceId: false,
				deleteHold: null,
				error: null,
			};
		},
		libsync_home: () => state.home,
		libsync_inspect_folder: () => null,
		libsync_rename: (args) => {
			const name = String(args.get("name") ?? "").trim();
			if (name === "") {
				throw new Error("A library needs a name.");
			}
			if (state.home.kind !== "none") {
				state.home = { ...state.home, name };
			}
			return name;
		},
		libsync_join_folder: () => ({
			sent: 0,
			received: 0,
			unreadable: 0,
			held: 0,
			clockWrong: false,
			newDeviceId: false,
			deleteHold: null,
			error: null,
		}),
		libsync_status: () => ({
			auto: state.libraryAuto,
			last: state.lastLibrarySync,
			hold: state.deleteHold,
		}),
		libsync_set_auto: (args) => {
			state.libraryAuto = args.get("on") === true;
		},
		libsync_sync_now: () => {
			state.lastLibrarySync = {
				at: Math.floor(Date.now() / 1000),
				sent: state.unsent,
				received: 0,
				songsGone: 0,
				error: null,
			};
			state.unsent = 0;
		},
		libsync_decide_deletes: () => {
			state.deleteHold = null;
		},
		list_file_removals: () => (state.tracks.length > 0 ? state.fileRemovals : []),
		list_removed_songs: () => (state.tracks.length > 0 ? state.removedSongs : []),
		restore_removed_songs: (args) => restoreSongs(state, args.get("audioFps")),
		keep_file_removals: (args) => keepRemovals(state, args.get("audioFps")),
		streamed_songs: () => ({
			count: state.tracks.filter((track) => track.fileState === "streamed").length,
			playable: true,
		}),
		remove_unavailable_streamed_songs: () => 0,
		libsync_leave: (args) => {
			// Leaving a library kept on a destination forgets the destination too.
			if (state.home.kind === "target") {
				forgetDestination(state, state.home.targetId);
			}
			state.home = { kind: "none" };
			return settleStreamed(state, args.get("streamed"));
		},
		remove_sync_target: (args) => {
			const id = count(args.get("id"));
			forgetDestination(state, id);
			if (state.home.kind === "target" && state.home.targetId === id) {
				state.home = { kind: "none" };
			}
			return settleStreamed(state, args.get("streamed"));
		},
		apply_file_removals: (args) => settleRemovals(state, args.get("audioFps")),
		list_library_changes: () => (state.tracks.length > 0 ? state.libraryChanges : []),
		undo_library_changes: (args) => {
			state.libraryChanges = state.libraryChanges.map((batch) =>
				batch.id === args.get("batch") ? { ...batch, undone: true } : batch,
			);
			return { reverted: 3, skipped: 0 };
		},
		get_device_name: () => state.deviceName,
		set_device_name: (args) => {
			state.deviceName = text(args.get("name")) || "booth-macbook";
			return state.deviceName;
		},
		tailscale_status: () => ({
			tailnet: "tail1234.ts.net",
			machines: [
				{
					name: "booth-macbook",
					hostName: "booth-macbook",
					os: "macOS",
					online: true,
					isSelf: true,
				},
				{ name: "studio-nas", hostName: "studio-nas", os: "linux", online: true, isSelf: false },
				{ name: "studio-mac", hostName: "studio-mac", os: "macOS", online: false, isSelf: false },
			],
		}),
		drive_list: () => {
			const shares = [
				{ name: "Music", isDir: true },
				{ name: EMPTY_SHARE, isDir: true },
			];
			// The tutorial lights the first folder listed, so a share it has put to use is left
			// out, the empty one comes first, and each chapter picks a folder of its own.
			return state.tutorial
				? shares
						.filter((share) => !state.destinations.some((d) => d.path[0] === share.name))
						.reverse()
				: shares;
		},
		service_flags: () => [...state.services],
		set_service_enabled: (args) =>
			state.services.set(text(args.get("id")), args.get("enabled") === true ? "on" : "off"),
	};
}

function exportCommands(state: State): Record<string, Command> {
	const configured = () => state.tracks.length > 0;
	const selection = (key: string) => state.selections.get(key) ?? DEFAULT_SELECTION;
	const saveSelection = (key: string, args: Args) => {
		const saved = args.get("selection") as ExportSelection;
		state.selections.set(key, saved);
		return saved;
	};
	const none = { path: null, exportedAt: null, playlists: 0, tracks: 0, error: null };
	return {
		// The tutorial has set up no rekordbox file: its chapters add their own destinations.
		rekordbox_status: () => (configured() && !state.tutorial ? REKORDBOX_STATUS : none),
		rekordbox_set_path: (args) => (args.get("path") === null ? none : REKORDBOX_STATUS),
		rekordbox_export: () => REKORDBOX_STATUS,
		rekordbox_selection: () => selection("rekordbox"),
		rekordbox_set_selection: (args) => saveSelection("rekordbox", args),
		rekordbox_library: () =>
			configured()
				? {
						tracks: REKORDBOX_STATUS.tracks,
						playlists: state.playlists.slice(0, 3).map((entry) => ({
							folders: [],
							name: entry.playlist.name,
							tracks: entry.trackIds.flatMap((id) =>
								state.tracks
									.filter((track) => track.id === id)
									.map((track) => ({ title: track.title, artist: track.artist })),
							),
						})),
					}
				: null,
		usb_drives: () => {
			if (state.device.drives === "picked") {
				return state.drivePicked ? [driveWith(state.stick)] : [];
			}
			return configured() && !state.ejectedDrives.has(USB_MOUNT) ? [driveWith(state.stick)] : [];
		},
		[DRIVE_ON_THE_PHONE]: () => driveWith(state.stick),
		phone_pick_drive: () => {
			state.drivePicked = true;
			return driveWith(state.stick);
		},
		phone_forget_drive: () => {
			state.drivePicked = false;
		},
		phone_pick_picture: onePixelPicture,
		phone_open_url: () => true,
		phone_page_shown: () => null,
		phone_haptic: () => null,
		phone_set_theme: () => null,
		usb_library: () => libraryOn(state.stick, state.tracks),
		usb_formats: () => formatsOn(state.stick),
		usb_backups: () =>
			state.stick.outputs === null
				? { count: 0, bytes: 0, latest: null }
				: { count: 3, bytes: 18_400_000, latest: "2026-11-15-221530" },
		usb_delete_backups: () => ({ count: 1, bytes: 6_100_000, latest: "2026-11-15-221530" }),
		// Null for a drive nothing was exported to.
		usb_export_selection: () => state.selections.get("usb") ?? null,
		usb_edit_playlists: (args) => {
			const edited = editStick(state.stick, args.get("edit") as UsbEdit);
			state.stick = edited.stick;
			return { library: libraryOn(state.stick, state.tracks), created: edited.created };
		},
		usb_reset: () => {
			state.stick = EMPTY_STICK;
			return 4;
		},
		export_lists: (args) =>
			sizesOf(
				exportListsOf(state, args.get("tagOnly") as string[], tagOrderArg(args)),
				state.tracks,
			),
		export_list_songs: (args) => {
			const key = JSON.stringify(args.get("origin"));
			const list = exportListsOf(state, args.get("tagOnly") as string[]).find(
				(candidate) => JSON.stringify(candidate.origin) === key,
			);
			return songsOf(state, list?.trackIds ?? []).map(songRefOf);
		},
		usb_export_preview: (args) => {
			const chosen = selectionArg(args);
			return usbDiffOf(
				state.stick,
				chosenForUsb(state, chosen, tagOrderArg(args)),
				chosen,
				state.tracks,
			);
		},
		export_word_tags: (args) => wordTagsOf(state, selectionArg(args), tagOrderArg(args)),
		usb_eject: (args) => {
			state.ejectedDrives.add(text(args.get("mount")));
			return null;
		},
		export_to_usb: (args) => usbExportRun(state, args).finish(),
	};
}

/** The selection an export command was sent. */
const selectionArg = (args: Args): ExportSelection => args.get("selection") as ExportSelection;

/** The sidebar's order an export or the smart playlists' tree was asked for in. */
const tagOrderArg = (args: Args): TagOrder =>
	args.has("tagOrder") ? tagOrderSchema.parse(args.get("tagOrder")) : TAGS_BY_NAME;

const songsOf = (state: State, ids: readonly number[]): Track[] => {
	const songs = new Map(state.tracks.map((track) => [track.id, track]));
	return ids.flatMap((id) => songs.get(id) ?? []);
};

/** What of the made-up library an export takes. */
type Exportable = Pick<
	State,
	"tracks" | "tags" | "playlists" | "smart" | "smartFolders" | "nameTemplates"
>;

/** Everything that can be exported, in the order an export writes it. */
function exportListsOf(
	state: Exportable,
	tagOnly: readonly string[],
	tagOrder: TagOrder = TAGS_BY_NAME,
): FakeExportList[] {
	const idsOf = (wanted: (track: Track) => boolean) =>
		state.tracks.filter(wanted).map((track) => track.id);
	const alone = new Set(tagOnly.map((tag) => tag.toLowerCase()));
	return [
		...state.playlists.map(({ playlist, trackIds }) => ({
			origin: { kind: "playlist", id: playlist.id } as const,
			...atTop(playlist.exportName ?? playlist.name),
			trackIds,
		})),
		...inSentOrder(tagsWithParents(state.tags), ({ name }) => name, tagOrder).map(
			({ name, exportName }) => ({
				origin: { kind: "tag", name } as const,
				// As `tagPlaylistName` names it; that module needs the real backend, which this must not.
				...atTop(exportName ?? name.split(TAG_SEP).join(" › ")),
				trackIds: idsOf((track) =>
					trackHasTag(track, name, alone.has(name.toLowerCase()) ? "tagOnly" : "withSubtags"),
				),
			}),
		),
		...smartPlacesOf(state, tagOrder).map(({ origin, folders, label, exportName, rules }) => ({
			origin,
			folders: folders.map(nameText),
			name: exportName ?? nameText(label),
			trackIds: idsOf((track) => matchRules(rules, track, NOW)),
		})),
	];
}

const atTop = (name: string) => ({ folders: [], name });

interface FakeSmartExport {
	origin: Extract<LibraryOrigin, { kind: "smart" | "computed" }>;
	folders: NamePart[][];
	label: NamePart[];
	/** Whether tags in the label can go by their emoji. */
	icons: boolean;
	exportName: SmartListing["exportName"];
	rules: SmartRules;
}

/** Every playlist of the tree with where it is exported, in its order, hidden ones last. */
function smartPlacesOf(state: Exportable, tagOrder: TagOrder = TAGS_BY_NAME): FakeSmartExport[] {
	const own = (smart: SmartListing, folders: NamePart[][]): FakeSmartExport => ({
		origin: { kind: "smart", id: smart.id },
		folders,
		label: smart.nameParts,
		icons: namingIcons(smart.naming),
		exportName: smart.exportName,
		rules: smart.rules,
	});
	const placed = placedPlaylists(smartTreeOf(state, tagOrder)).flatMap(({ node, folders }) => {
		if (node.type === "computed") {
			const { key, nameParts: label, rules } = node;
			const origin = { kind: "computed", key } as const;
			return [{ origin, folders, label, icons: true, exportName: null, rules }];
		}
		const smart = state.smart.find(({ id }) => id === node.id);
		return smart ? [own(smart, folders)] : [];
	});
	return [...placed, ...state.smart.filter((smart) => smart.hidden).map((smart) => own(smart, []))];
}

/** A smart playlist with the name its naming makes, as `smart_name.rs` names it. */
function withMadeName(state: State, smart: SmartListing): SmartListing {
	const parts = nameParts(smart.rules, smart.naming, state.nameTemplates);
	return parts
		? { ...smart, name: nameText(parts), nameParts: parts }
		: { ...smart, nameParts: [{ text: smart.name }] };
}

/** The tags with the parent levels they name, which the real library always has. */
function tagsWithParents(tags: readonly Tag[]): Pick<Tag, "name" | "exportName">[] {
	const all = new Map<string, Pick<Tag, "name" | "exportName">>();
	for (const { name } of tags) {
		const levels = name.split(TAG_SEP);
		for (let depth = 1; depth < levels.length; depth += 1) {
			const parent = levels.slice(0, depth).join(TAG_SEP);
			all.set(parent, { name: parent, exportName: null });
		}
	}
	for (const tag of tags) {
		all.set(tag.name, tag);
	}
	return [...all.values()];
}

/** The playlists, tags and smart playlists `selection` chooses that hold songs. */
function chosenForUsb(
	state: State,
	selection: ExportSelection,
	tagOrder: TagOrder,
): FakeExportList[] {
	const tags = new Set(selection.tags.map((tag) => tag.toLowerCase()));
	const isChosen = (origin: LibraryOrigin) => {
		switch (origin.kind) {
			case "tag":
				return tags.has(origin.name.toLowerCase());
			case "playlist":
				return selection.playlists.includes(origin.id);
			case "smart":
				return selection.smart.includes(origin.id);
			case "computed":
				return selection.computed.includes(origin.key);
		}
	};
	return exportListsOf(state, selection.tagOnly, tagOrder).filter(
		({ origin, trackIds }) => trackIds.length > 0 && isChosen(origin),
	);
}

/**
 * The tags the chosen lists' names show in words though emoji are on, as `labels::word_tags`
 * finds them; parent levels the made-up library has no tag for are left out.
 */
function wordTagsOf(state: State, selection: ExportSelection, tagOrder: TagOrder): WordTag[] {
	if (!state.exportEmoji) {
		return [];
	}
	const byPath = new Map(state.tags.map((tag) => [tag.name.toLowerCase(), tag]));
	const out = new Map<number, WordTag>();
	for (const { origin } of chosenForUsb(state, selection, tagOrder)) {
		for (const path of namedTags(state, origin)) {
			const tag = byPath.get(path.toLowerCase());
			if (tag === undefined || tag.icon !== null) {
				continue;
			}
			const word = out.get(tag.id) ?? { id: tag.id, path: tag.name, usedBy: [] };
			if (!word.usedBy.some((used) => JSON.stringify(used) === JSON.stringify(origin))) {
				word.usedBy.push(origin);
			}
			out.set(tag.id, word);
		}
	}
	return [...out.values()];
}

/**
 * The tags a list's exported name is made of: each level of a tag's path, or those of a smart
 * playlist's folders and name.
 */
function namedTags(state: State, origin: LibraryOrigin): string[] {
	if (origin.kind === "tag") {
		const tag = state.tags.find((candidate) => candidate.name === origin.name);
		if (tag?.exportName) {
			return [];
		}
		const levels = origin.name.split(TAG_SEP);
		return levels.map((_, depth) => levels.slice(0, depth + 1).join(TAG_SEP));
	}
	const placed = smartPlacesOf(state).find(
		(place) => JSON.stringify(place.origin) === JSON.stringify(origin),
	);
	if (placed === undefined) {
		return [];
	}
	const { exportName, icons, folders, label } = placed;
	const own = exportName === null && icons ? label : [];
	return [...folders.flat(), ...own].flatMap((part) => ("tag" in part ? [part.tag] : []));
}

/** The drive each scenario plugs in, and what was last exported to it. */
function pluggedIn(scenario: Scenario, library: Exportable): Pick<State, "stick" | "selections"> {
	if (!SET_UP.has(scenario) || scenario === "usb-first") {
		return { stick: EMPTY_STICK, selections: new Map() };
	}
	const used = usedStick(library.tracks, exportListsOf(library, []), DEFAULT_SELECTION.usbOutputs);
	const saved: ExportSelection = {
		...DEFAULT_SELECTION,
		...(scenario === "usb-changes" && { usbMode: "replaceAll" }),
		...(scenario === "usb-gemini" && {
			usbOutputs: { ...DEFAULT_SELECTION.usbOutputs, gemini: true },
		}),
		// Vocal has an emoji, Genre › House none.
		...(scenario === "usb-emoji" && { tags: ["Genre/House", "Vocal"] }),
	};
	// The rekordbox file and the Jellyfin server take the same choice, so each warns alike.
	const alike = scenario === "usb-emoji" ? ["rekordbox", `jellyfin:${NAS_TARGET_ID}`] : [];
	return {
		stick: scenario === "usb-tight" ? { ...used, freeBytes: 48_000_000 } : used,
		selections: new Map([
			["usb", saved],
			...alike.map((key): [string, ExportSelection] => [key, saved]),
		]),
	};
}

/** The songs of `usb-gemini`: some of them in a format its players do not load. */
const partlyFlac = (tracks: Track[]): Track[] =>
	tracks.map((track) =>
		track.id % 8 === 0 ? { ...track, path: track.path.replace(/\.mp3$/, ".flac") } : track,
	);

/** An export to the made-up drive: finishing it changes what is on the drive. */
function usbExportRun(state: State, args: Args): TimedUsbExport {
	const selection = selectionArg(args);
	const chosen = chosenForUsb(state, selection, tagOrderArg(args));
	const run = usbExportOf(state.stick, chosen, selection, state.tracks);
	return {
		...run,
		finish: () => {
			const { stick, report } = run.finish();
			state.stick = stick;
			state.selections.set("usb", selection);
			return report;
		},
	};
}

/** An export the page works through over time, answering as `export_to_usb` does at its end. */
export type TimedUsbExport = Omit<UsbExportRun, "finish"> & { finish: () => UsbExportReport };

/** The songs `analyze_tracks` would analyse: those named, or every one not analysed yet. */
function songsToAnalyse(state: State, args: Args): Track[] {
	const asked = new Set(numbers(args.get("trackIds")));
	return state.tracks.filter((track) => (asked.size === 0 ? !track.analyzed : asked.has(track.id)));
}

/** Records what analysis found for `track`, as the tutorial's made-up library knows it. */
function analyseSong(state: State, track: Track) {
	const found = state.found.get(track.id);
	Object.assign(track, { analyzed: true, bpm: found?.bpm ?? null, key: found?.key ?? null });
}

/**
 * Analyses `trackIds` (every song not analysed yet when none are named) all at once. Only the
 * tutorial finds anything: the made-up library's songs are analysed already. The harness page
 * drives the same work over time with `AnalysisRun`.
 */
function analyzeTracks(state: State, args: Args) {
	const chosen = songsToAnalyse(state, args);
	if (state.tutorial) {
		for (const track of chosen) {
			analyseSong(state, track);
		}
	}
	return { analyzed: state.tutorial ? chosen.length : 0, failed: 0, cancelled: 0, tags: null };
}

/**
 * One analysis worked through a song at a time, so the page can send progress between songs the
 * way the real backend does.
 */
export interface AnalysisRun {
	/** Where each song to analyse is, in the order they are worked on. */
	paths: readonly string[];
	/** Records the result for the song at `index`. */
	finishSong: (index: number) => void;
}

/** Moves the tutorial's songs waiting in Downloads into the library. */
function importPending(state: State) {
	const imported = state.pending.length;
	state.tracks = [...state.tracks, ...state.pending];
	state.pending = [];
	return { imported, images: 0, converted: [], covers: 0, failed: [] };
}

function importCommands(state: State): Record<string, Command> {
	const configured = () => state.tracks.length > 0 || state.tutorial;
	// Added and removed folders, so the list shows the change.
	let folders = state.tutorial ? [] : [...IMPORT_FOLDERS];
	const scan = () => (state.tutorial ? buildTutorialImportScan(state.pending) : buildImportScan());
	return {
		import_folders: () => (configured() ? folders : []),
		import_add_folder: (args) => {
			const folder = {
				id: (Math.max(0, ...folders.map((f) => f.id)) + 1) as ImportFolderId,
				path: text(args.get("path")),
				enabled: true,
				convertAac: args.get("convertAac") === true,
				autoImport: args.get("autoImport") === true,
			};
			folders = [...folders, folder];
			return folder;
		},
		import_remove_folder: (args) => {
			folders = folders.filter((f) => f.id !== args.get("id"));
		},
		import_scan: scan,
		import_cached: () => (configured() && folders.length > 0 ? scan() : null),
		import_run: () =>
			state.tutorial
				? importPending(state)
				: { imported: 0, images: 0, converted: [], covers: 0, failed: [] },
		import_preview: () => `${DOWNLOADS_FOLDER}/preview.mp3`,
		fs_list: (args) => listFolder(state.tracks, libraryFolder(args.get("path"))),
		fs_dir_sizes: (args) => folderSizes(state.tracks, libraryFolder(args.get("path"))),
		fs_make_dir: (args) => `${text(args.get("parent"))}/${text(args.get("name"))}`,
		fs_rename: (args) => text(args.get("path")),
		fs_copy: () => [],
		fs_move: (args) => moveFiles(state, strings(args.get("paths")), text(args.get("dest"))),
		fs_trash: (args) => trashFiles(state, strings(args.get("paths"))),
	};
}

/** The way from the top folder down to `path`, as the file picker's crumbs. */
function pickerCrumbs(path: string): { name: string; path: string }[] {
	const parts = path.split("/").filter((part) => part !== "");
	return [
		{ name: "/", path: "/" },
		...parts.map((name, i) => ({ name, path: `/${parts.slice(0, i + 1).join("/")}` })),
	];
}

/** The smallest PNG there is: one transparent pixel, for a picture picked as a cover. */
const ONE_PIXEL_PNG =
	"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";

/** The file picker's view of this made-up computer; the library folder shows the library. */
function pickerCommands(state: State): Record<string, Command> {
	const entries = (path: string): FsEntry[] => {
		const inLibrary = path === LIBRARY_ROOT || path.startsWith(`${LIBRARY_ROOT}/`);
		return inLibrary ? listFolder(state.tracks, libraryFolder(path)) : (PICKER_FOLDERS[path] ?? []);
	};
	return {
		clipboard_read_text: () => "Pasted text",
		picker_places: () => PICKER_PLACES,
		picker_list: (args) => {
			const path = text(args.get("path")).replace(/(?<=.)\/+$/, "");
			return { path, crumbs: pickerCrumbs(path), entries: entries(path) };
		},
		picker_make_dir: (args) => `${text(args.get("parent"))}/${text(args.get("name")).trim()}`,
		picker_read_image: onePixelPicture,
	};
}

function onePixelPicture(): ArrayBuffer {
	return Uint8Array.from(atob(ONE_PIXEL_PNG), (character) => character.charCodeAt(0)).buffer;
}

/** What the app's plugins answer. */
function pluginCommands(): Record<string, Command> {
	return {
		"plugin:app|version": () => "0.1.0",
		"plugin:updater|check": () => null,
	};
}

export interface FakeBackend {
	/** The made-up performance engine and DDJ-400 behind `perform_…`. */
	perform: PerformSimulator;
	/** Answers one command; `handled` is false when nothing in the harness knows it. */
	run: (command: string, args: Record<string, unknown>) => { handled: boolean; result: unknown };
	/** Whether the harness has an answer for a command, without running it. */
	knows: (command: string) => boolean;
	/** Tells one state of the library from another; how a device views it is no part of that. */
	fingerprint: () => string;
	trackByPath: (path: string) => Track | undefined;
	trackById: (id: number) => Track | undefined;
	/**
	 * The cover a song shows in place of its album's: a release's picture, `null` for none, and
	 * `undefined` when the album's own shows. `source` is a song's id or path.
	 */
	coverOf: (source: string) => ReleaseId | null | undefined;
	/** What `analyze_tracks` with `args` would work through; `null` outside the tutorial. */
	analysisRun: (args: Record<string, unknown>) => AnalysisRun | null;
	/** The run the Backup on a destination would make now; `null` when it is not one. */
	backupWork: (targetId: number) => BackupWork | null;
	/** The states a whole restore goes through from here; `null` while none goes on. */
	restoreStates: () => RestoreState[] | null;
	setRestoreState: (state: RestoreState) => void;
	/** Shows a Backup in another state, until its next run. */
	setBackupStatus: (targetId: number, status: BackupStatus) => void;
	/** What `export_to_usb` with `args` would write. */
	usbExportRun: (args: Record<string, unknown>) => TimedUsbExport;
}

/** Commands that only change something the harness does not model: they succeed and do nothing. */
const ACCEPTED = new Set([
	"player_play",
	"player_set_queue",
	"player_next",
	"player_previous",
	"player_resume",
	"player_pause",
	"player_seek",
	"player_set_repeat",
	"player_set_source",
	"cancel_analysis",
	"dismiss_carry",
	"remove_missing_now",
	"update_sync_target",
	"jellyfin_forget",
	"dismiss_sync_runs",
	"dismiss_activity",
	"share_item",
	"make_private",
	"restore_deleted",
	"resolve_clash",
	"fs_reveal",
	"fs_undo_create",
	"open_privacy_settings",
	"audit_place",
	"tag_value_create",
	"import_trash",
	"import_update_folder",
	"usb_reveal",
	"plugin:process|restart",
]);

/**
 * What the made-up engine has of a song to put on a deck, or the sentence the real engine fails
 * with: a song streamed from the Remote Library has no file here to play.
 */
function performSong(state: State, trackId: number): SimSong {
	const track = state.tracks.find((candidate) => candidate.id === trackId);
	if (track === undefined) {
		throw new Error("This song is no longer in the library");
	}
	if (track.fileState === "streamed") {
		throw new Error("This song is not on this device. Keep it here to play it");
	}
	const analysis = buildAnalysis(track);
	const cues = cuesOf(state, track.id);
	return {
		trackId: track.id,
		length: (track.durationMs ?? 0) / 1000,
		bpm: analysis?.gridBpm ?? null,
		firstBeat: analysis?.firstBeat ?? 0,
		hotCues: [0, 1, 2, 3, 4, 5, 6, 7].map(
			(pad) => cues.find((cue) => cue.slot === pad)?.start ?? null,
		),
		cuePoint: cues.find((cue) => cue.main)?.start ?? 0,
	};
}

/** The decks and mixer of performance mode, on the made-up engine. */
function performCommands(state: State, perform: PerformSimulator): Record<string, Command> {
	return {
		perform_start: (args) => perform.start(outputChoiceSchema.parse(args.get("output"))),
		perform_outputs: () => perform.outputs(),
		perform_set_output: (args) => perform.setOutput(outputChoiceSchema.parse(args.get("output"))),
		perform_stop: () => perform.stop(),
		perform_control: (args) => perform.apply(controlSchema.parse(args.get("control"))),
		perform_load: (args) => {
			const deck = deckIdSchema.parse(args.get("deck"));
			perform.load(deck, performSong(state, count(args.get("trackId"))));
		},
	};
}

/** The engine for a scenario: `perform-set` has a DDJ-400 and two songs playing mid-set. */
function performFor(scenario: Scenario, state: State): PerformSimulator {
	// As the Rust session keeps them: a moved hot cue keeps its name and colour, a new one has none.
	const keepHotCues = (trackId: number, changes: readonly SimHotCueChange[]) => {
		const had = cuesOf(state, trackId);
		const edits = changes.map(({ pad, start }): CueEdit => {
			const known = had.find((cue) => cue.slot === pad);
			const moved = { start, name: known?.name ?? "", color: known?.color ?? "" };
			return { kind: "pad", pad, cue: start === null ? null : { ...moved, start } };
		});
		state.cues.set(trackId, edits.reduce(withCueEdit, had));
	};
	if (scenario !== "perform-set") {
		return createPerformSimulator(NOTHING_PLUGGED_IN, keepHotCues);
	}
	const perform = createPerformSimulator(DDJ_400, keepHotCues);
	playSet(perform, state);
	return perform;
}

/** Puts two of the library's songs on the decks, playing mid-set. */
function playSet(perform: PerformSimulator, state: State): void {
	// Analysed songs with hot cues, on this device: the made-up cues are on odd ids.
	const [first, second] = state.tracks.filter(
		(track) => track.analyzed && track.fileState === "here" && track.id % 2 === 1,
	);
	if (first !== undefined && second !== undefined) {
		playingSet(perform, performSong(state, first.id), performSong(state, second.id));
	}
}

/** Sorts the library by genre, as its person would have it by then. */
function sortLibrary(state: State): void {
	Object.assign(state, sorted(state));
	recountTags(state);
}

/** What a chapter starts with that none of `device`'s steps makes, by the device it starts on. */
const BROUGHT: Record<FakeDevice, Partial<Record<ChapterId, (state: State) => void>>> = {
	computer: { group: sortLibrary },
	iphone: {
		quickTag: sortLibrary,
		share: (state) =>
			Object.assign(state, withSongDeletedOnTheComputer(state, state.device.songs === "folder")),
	},
};

/** Brings the tutorial's library to where a chapter starts, when no step takes it there. */
const tutorialCommands = (state: State, on: FakeDevice): Record<string, Command> => {
	const start = (device: FakeDevice, chapter: unknown) => {
		if (state.tutorial) {
			BROUGHT[device][chapter as ChapterId]?.(state);
		}
	};
	return {
		tutorial_start_chapter: (args) => start(on, args.get("chapter")),
		/** The phone beside this computer starts one, on the library they share. */
		[PHONE_STARTS_CHAPTER]: (args) => start("iphone", args.get("chapter")),
	};
};

/** `state` as text, without the settings of the pages: a sort order is no change to the library. */
const fingerprintOf = ({ settings: _views, ...library }: State): string =>
	JSON.stringify(library, (_key, value: unknown) =>
		value instanceof Map || value instanceof Set ? [...value] : value,
	);

/** The fake backend for `scenario`; the tutorial's starts at `tutorialStart`'s chapter. */
export function createFakeBackend(
	scenario: Scenario,
	tutorialStart: ChapterId = "home",
	on: FakeDevice = "computer",
): FakeBackend {
	const state = createState(scenario, tutorialStart, on);
	const perform = performFor(scenario, state);
	const commands: Record<string, Command> = {
		...libraryCommands(state),
		...analysisCommands(state),
		...playlistCommands(state),
		...tagCommands(state),
		...jellyfinCommands(state),
		...syncCommands(state),
		...backupCommands(state),
		...restoreCommands(state),
		...exportCommands(state),
		...importCommands(state),
		...pickerCommands(state),
		...pluginCommands(),
		...performCommands(state, perform),
		...tutorialCommands(state, on),
	};
	return {
		perform,
		run: (command, args) => {
			const handler = commands[command];
			if (handler) {
				return { handled: true, result: handler(new Map(Object.entries(args))) ?? null };
			}
			return { handled: ACCEPTED.has(command), result: null };
		},
		knows: (command) => command in commands || ACCEPTED.has(command),
		fingerprint: () => fingerprintOf(state),
		trackByPath: (path) => state.tracks.find((track) => track.path === path),
		trackById: (id) => state.tracks.find((track) => track.id === id),
		coverOf: (source) => {
			const track = /^\d+$/.test(source)
				? state.tracks.find((candidate) => candidate.id === Number(source))
				: state.tracks.find((candidate) => candidate.path === source);
			return track === undefined ? undefined : state.covers.get(track.id);
		},
		backupWork: (targetId) => backupWorkOf(state, targetId),
		restoreStates: () =>
			state.restoring.restore === null ? null : restoreStates(songsToRestore(state)),
		setRestoreState: (next) => {
			state.restoring = { ...state.restoring, state: next };
		},
		setBackupStatus: (targetId, status) => {
			const backup = state.backups.get(targetId);
			if (backup !== undefined) {
				backup.status = status;
			}
		},
		usbExportRun: (args) => usbExportRun(state, new Map(Object.entries(args))),
		analysisRun: (args) => {
			if (!state.tutorial) {
				return null;
			}
			const songs = songsToAnalyse(state, new Map(Object.entries(args)));
			return {
				paths: songs.map((song) => song.path),
				finishSong: (index) => {
					const song = songs[index];
					if (song !== undefined) {
						analyseSong(state, song);
					}
				},
			};
		},
	};
}
