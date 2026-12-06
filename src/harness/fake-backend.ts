import type {
	DeleteHold,
	DuplicateGroup,
	EditHistoryQuery,
	ExportSelection,
	FileRemoval,
	FsEntry,
	HistoryDeviceEdits,
	IgnoreRule,
	ImportFolderId,
	ItemKind,
	LibraryChangeBatch,
	Scope,
	SmartListing,
	SmartPlaylist,
	SmartRules,
	Tag,
	Track,
	TrackAnalysis,
} from "#/lib/api.ts";
import { tagIconSchema } from "#/lib/item-labels.ts";
import { tagWithin, trackHasTag } from "#/lib/tag-tree.ts";
import {
	buildAnalysis,
	buildPlaylists,
	buildSmartPlaylists,
	buildTags,
	buildTracks,
	DAY,
	type FakePlaylist,
	LIBRARY_ROOT,
	NOW,
} from "./fake-library.ts";
import {
	buildActivity,
	buildAuditIssues,
	buildDuplicates,
	buildEditHistory,
	buildImportScan,
	buildMissing,
	buildNasActions,
	buildRunFiles,
	buildSyncHistory,
	buildTargets,
	buildUsbLibrary,
	CLASHES,
	DEFAULT_SELECTION,
	DELETE_HOLD,
	DOWNLOADS_FOLDER,
	FILE_REMOVALS,
	IMPORT_FOLDERS,
	LIBRARY_CHANGES,
	NAS_TARGET_ID,
	PICKER_FOLDERS,
	PICKER_PLACES,
	R2_TARGET_ID,
	RECENTLY_DELETED,
	REKORDBOX_STATUS,
	relOf,
	STREAMED_REMOVAL_WITHOUT_FILE,
	USB_DRIVES,
	USB_FORMATS,
} from "./fake-places.ts";

/**
 * The backend the harness runs the app against: every Tauri command answered from memory.
 * Reads return the made-up library; the common edits (playlists, tags, settings) change it so a
 * click shows its result, and the rest succeed without doing anything.
 */

/**
 * `full`: a library with every source and destination set up. `empty`: a first launch.
 * `large`: `full` with about 1,400 songs, for how the app holds up at a real library's size.
 */
export type Scenario = "full" | "empty" | "large" | "newer-library";

export const SCENARIOS: readonly Scenario[] = ["full", "empty", "large", "newer-library"];

/** How many times `large` repeats the library. */
const LARGE_COPIES = 12;

/** A command's arguments, by name. */
type Args = ReadonlyMap<string, unknown>;
type Command = (args: Args) => unknown;

/** The layout of the library database the real backend reads (`db::SCHEMA_VERSION`). */
const SCHEMA_VERSION = 3;

interface State {
	/** A newer manplay set up the library, so the backend left it closed. */
	newerLibrary: boolean;
	streamCacheUsed: number;
	streamCacheLimit: number;
	newSharedSongs: "stream" | "download";
	root: string | null;
	tracks: Track[];
	tags: Tag[];
	playlists: FakePlaylist[];
	smart: SmartListing[];
	settings: Map<string, string | null>;
	services: Map<string, string>;
	/** A Discogs token is saved, so lookups ask Discogs too. */
	discogsToken: boolean;
	selections: Map<string, ExportSelection>;
	deviceName: string;
	/** Whether the shared library syncs on its own. */
	libraryAuto: boolean;
	/** Whether this device is in the shared library on the NAS; Leave takes it out. */
	inLibrary: boolean;
	/** Deletions from another device waiting for a choice, until one is made. */
	deleteHold: DeleteHold | null;
	libraryChanges: LibraryChangeBatch[];
	fileRemovals: FileRemoval[];
	defaultScope: Scope;
	/** Destination-only files ignored, by destination. */
	ignored: Map<number, IgnoreRule[]>;
	analysis: { keyFormat: "musical" | "camelot"; replaceEdits: boolean };
	/** Paths sent to the Trash: files from the Files page and copies of duplicates. */
	trashed: Set<string>;
}

function createState(scenario: Scenario): State {
	const newerLibrary = scenario === "newer-library";
	const setUp = scenario !== "empty" && !newerLibrary;
	const tracks = setUp ? buildTracks(scenario === "large" ? LARGE_COPIES : 1) : [];
	return {
		newerLibrary,
		streamCacheUsed: setUp ? 1_830_000_000 : 0,
		streamCacheLimit: 5 * 1024 * 1024 * 1024,
		newSharedSongs: "stream",
		root: setUp ? LIBRARY_ROOT : null,
		tracks,
		tags: setUp ? buildTags(tracks) : [],
		playlists: setUp ? buildPlaylists(tracks) : [],
		smart: setUp ? buildSmartPlaylists() : [],
		settings: new Map(),
		services: new Map(),
		discogsToken: false,
		selections: new Map(),
		deviceName: "booth-macbook",
		libraryAuto: true,
		inLibrary: true,
		deleteHold: DELETE_HOLD,
		libraryChanges: LIBRARY_CHANGES,
		fileRemovals: FILE_REMOVALS,
		defaultScope: "shared",
		ignored: new Map(),
		analysis: { keyFormat: "camelot", replaceEdits: false },
		trashed: new Set(),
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

/** Whether the song has a rule's tag entry, as far as the rules let it reach. */
function ruleTagMatches(track: Track, rules: SmartRules, name: string): boolean {
	const alone = rules.tagOnly.some((t) => t.toLowerCase() === name.toLowerCase());
	return trackHasTag(track, name, alone ? "tagOnly" : "withSubtags");
}

function addedMatches(track: Track, rules: SmartRules): boolean {
	const added = rules.added;
	if (added === null) {
		return true;
	}
	if (added.kind === "after") {
		return track.addedAt >= added.date;
	}
	if (added.kind === "before") {
		return track.addedAt < added.date;
	}
	const days = { days: 1, weeks: 7, months: 30 }[added.unit];
	return track.addedAt >= NOW - added.amount * days * DAY;
}

function bpmMatches(track: Track, rules: SmartRules): boolean {
	if (rules.bpmMin === null && rules.bpmMax === null) {
		return true;
	}
	return (
		track.bpm !== null &&
		track.bpm >= (rules.bpmMin ?? 0) &&
		track.bpm <= (rules.bpmMax ?? Number.POSITIVE_INFINITY)
	);
}

function smartMatches(track: Track, rules: SmartRules): boolean {
	return (
		rules.allTags.every((tag) => ruleTagMatches(track, rules, tag)) &&
		(rules.anyTags.length === 0 ||
			rules.anyTags.some((tag) => ruleTagMatches(track, rules, tag))) &&
		!rules.noneTags.some((tag) => ruleTagMatches(track, rules, tag)) &&
		addedMatches(track, rules) &&
		bpmMatches(track, rules)
	);
}

function smartPreview(state: State, rules: SmartRules) {
	const matches = state.tracks.filter((track) => smartMatches(track, rules));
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
		tag.trackCount = state.tracks.filter((track) => track.tags.includes(tag.name)).length;
	}
}

function tagTracks(state: State, name: string, trackIds: readonly number[]): void {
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
		});
	}
	for (const track of state.tracks) {
		if (trackIds.includes(track.id) && !track.tags.includes(name)) {
			track.tags.push(name);
		}
	}
	recountTags(state);
}

function untagTrack(state: State, name: string, trackId: number): void {
	const track = state.tracks.find((candidate) => candidate.id === trackId);
	if (track) {
		track.tags = track.tags.filter((tag) => tag !== name);
	}
	recountTags(state);
}

/**
 * Renames each tag in `from`, with its subtags, to `to` (merging into a tag already there), or
 * deletes them when `to` is null, on the songs and in the tag list.
 */
function migrateTags(state: State, from: readonly string[], to: string | null): void {
	const moved = (tag: string): string | null => {
		const old = from.find((name) => tagWithin(tag, name));
		if (old === undefined) {
			return tag;
		}
		return to === null ? null : to + tag.slice(old.length);
	};
	for (const track of state.tracks) {
		const renamed = track.tags.map(moved).filter((tag) => tag !== null);
		track.tags = [...new Set(renamed)];
	}
	const kept = new Map<string, Tag>();
	for (const tag of state.tags) {
		const name = moved(tag.name);
		if (name !== null && !kept.has(name.toLowerCase())) {
			kept.set(name.toLowerCase(), { ...tag, name });
		}
	}
	state.tags = [...kept.values()];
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
function keepRemovals(state: State, audioFps: unknown): { kept: number; noFile: string[] } {
	const asked = Array.isArray(audioFps) ? audioFps : [];
	const lost = state.fileRemovals.filter(
		(removal) =>
			removal.audioFp === STREAMED_REMOVAL_WITHOUT_FILE && asked.includes(removal.audioFp),
	);
	const allowed = asked.filter((fp) => fp !== STREAMED_REMOVAL_WITHOUT_FILE);
	return { kept: settleRemovals(state, allowed), noFile: lost.map((removal) => removal.title) };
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
	return buildDuplicates(state.tracks)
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
	state.tracks = state.tracks.filter((track) => !paths.some((path) => isWithin(track.path, path)));
}

function libraryCommands(state: State): Record<string, Command> {
	return {
		list_tracks: () => state.tracks,
		get_library_root: () => state.root,
		newer_library: () =>
			state.newerLibrary ? { found: SCHEMA_VERSION + 1, supported: SCHEMA_VERSION } : null,
		library_status: () => ({ missing: state.tracks.length > 0 ? 2 : 0, graceDays: 30 }),
		list_missing: () => buildMissing(state.tracks).filter(() => state.tracks.length > 0),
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
		scan_library: () => state.tracks.length,
		rescan_library: () => (state.root === null ? null : state.tracks.length),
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
					track.fileState = "here";
				}
			}
			return null;
		},
		stream_only: (args) => {
			const ids = numbers(args.get("trackIds"));
			let streamed = 0;
			for (const track of state.tracks) {
				if (ids.includes(track.id) && track.fileState === "here") {
					track.fileState = "streamed";
					streamed += 1;
				}
			}
			return { streamed, keptByPlaylist: 0, notOnDestination: 0 };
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

function analysisCommands(state: State): Record<string, Command> {
	const trackOf = (args: Args) => state.tracks.find((track) => track.id === args.get("trackId"));
	// Grids saved in the grid editor, by track id, so an edit stays edited.
	const grids = new Map<number, Pick<TrackAnalysis, "gridBpm" | "firstBeat" | "barOffset">>();
	const analysisOf = (args: Args) => {
		const track = trackOf(args);
		const analysis = track ? buildAnalysis(track) : null;
		const grid = track ? grids.get(track.id) : undefined;
		return analysis && grid ? { ...analysis, ...grid } : analysis;
	};
	const setBeatGrid = (args: Args) => {
		const track = trackOf(args);
		if (track) {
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
		analysis_failures: () =>
			state.tracks
				.filter((track) => !track.analyzed)
				.slice(0, 1)
				.map((track) => ({ path: track.path, error: "could not decode the audio" })),
		save_analysis_to_files: () => ({ written: 0, unchanged: state.tracks.length, failed: [] }),
		analyze_tracks: () => ({ analyzed: 0, failed: 0, cancelled: 0, tags: null }),
		set_tempo_key: () => FIX_NOTHING,
		track_analysis: analysisOf,
		set_beat_grid: setBeatGrid,
		track_cues: (args) =>
			count(args.get("trackId")) % 2 === 0
				? []
				: [
						{ slot: null, start: 0.3, name: "", color: "", main: true },
						{ slot: 0, start: 32.4, name: "Intro", color: "#2bd4a0", main: false },
						{ slot: 1, start: 96.1, name: "Drop", color: "#f2545b", main: false },
						{ slot: 2, start: 160.6, name: "Break", color: "#4d9df7", main: false },
					],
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
		remove_from_playlist: (args) => {
			const entry = find(args.get("playlistId"));
			if (entry) {
				entry.trackIds = entry.trackIds.filter((id) => id !== args.get("trackId"));
				entry.playlist.trackCount = entry.trackIds.length;
			}
		},
		smart_playlists: () => state.smart,
		smart_playlist_save: (args) => {
			const saved = args.get("playlist") as SmartPlaylist;
			const id = saved.id === 0 ? Math.max(0, ...state.smart.map((s) => s.id)) + 1 : saved.id;
			const sharing = state.smart.find((smart) => smart.id === id);
			state.smart = [
				...state.smart.filter((smart) => smart.id !== id),
				{
					scope: state.defaultScope,
					hidden: false,
					held: false,
					exportName: null,
					...sharing,
					...saved,
					id,
				},
			];
			return { ...saved, id };
		},
		smart_playlist_delete: (args) => {
			state.smart = state.smart.filter((smart) => smart.id !== args.get("id"));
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

function lookupSongs(state: State, paths: string[]) {
	if (state.services.get("lookup") !== "on") {
		throw new Error(LOOKUP_OFF);
	}
	const songs = state.tracks.filter((t) =>
		paths.some((p) => t.path === p || t.path.startsWith(`${p}/`)),
	);
	return songs.map((track, index) => {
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
		tag_tracks: (args) => tagTracks(state, text(args.get("name")), numbers(args.get("trackIds"))),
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
		tags_write: () => FIX_NOTHING,
		tags_write_many: () => FIX_NOTHING,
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
		tags_lookup_cover: () => COVER_NOTHING,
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
		private_preview: () => ({ name: "Peak Time", usedBy: ["Peak, no vocals"] }),
		list_clashes: () => (state.tracks.length > 0 ? CLASHES : []),
		clash_combine_preview: () => ({ sharesLocal: false, songs: 31, name: "Peak Time" }),
		list_recently_deleted: () => (state.tracks.length > 0 ? RECENTLY_DELETED : []),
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

function syncCommands(state: State): Record<string, Command> {
	// Removing a destination takes it off the list, so the sidebar shows it go.
	const removedTargets = new Set<unknown>();
	const targets = () =>
		(state.tracks.length > 0 ? buildTargets(state.tracks) : []).filter(
			(target) => !removedTargets.has(target.id),
		);
	const scanOf = (targetId: unknown) => {
		const target = targets().find((candidate) => candidate.id === targetId);
		if (!target) {
			return null;
		}
		const busy = targetId === NAS_TARGET_ID;
		const rules = state.ignored.get(target.id) ?? [];
		const covers = (rule: IgnoreRule, rel: readonly string[]) => {
			const own = rule.rel.join("/").toLowerCase();
			const path = rel.join("/").toLowerCase();
			return rule.scope === "file" ? path === own : path.startsWith(`${own}/`);
		};
		const hidden = (rel: readonly string[]) => rules.some((rule) => covers(rule, rel));
		const allActions = busy ? buildNasActions(state.tracks) : [];
		const actions = allActions.filter((a) => !(a.kind === "delete" && hidden(a.rel)));
		const allMissing = busy
			? [
					{
						rel: ["Odessa Vale", "Paper Lanterns", "08 Quiet Harbour (Live).mp3"],
						size: 12_480_112,
						otherFormat: null,
					},
					{
						rel: ["Halden", "Fjordlight", "07 Distant Tide.flac"],
						size: 41_802_556,
						otherFormat: "mp3",
					},
				]
			: [];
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
		add_sync_target: () => NAS_TARGET_ID,
		add_r2_target: () => R2_TARGET_ID,
		sync_history: () => (state.tracks.length > 0 ? buildSyncHistory() : []),
		sync_run_files: (args) => buildRunFiles(count(args.get("runId"))),
		edit_history: (args) => {
			const query = (args.get("query") ?? {}) as Partial<EditHistoryQuery>;
			const limit = query.limit ?? 200;
			return buildEditHistory(state.tracks)
				.filter((e) => query.trackId === undefined || e.song?.trackId === query.trackId)
				.filter((e) => query.device === undefined || e.device.id === query.device)
				.filter((e) => query.batch === undefined || e.batch === query.batch)
				.filter((e) => !query.kinds?.length || query.kinds.includes(e.kind))
				.filter((e) => query.before === undefined || e.n < query.before)
				.slice(0, limit);
		},
		edit_history_devices: () => {
			const all = buildEditHistory(state.tracks);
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
		activity_history: (args) =>
			state.tracks.length > 0 ? buildActivity(text(args.get("source"))) : [],
		sync_scans: () => ({
			scans: targets().map((target) => {
				const scan = scanOf(target.id);
				return {
					targetId: target.id,
					planId: `plan-${target.id}`,
					scannedAt: NOW - 420,
					error: null,
					toPull: scan?.pull.missing.length ?? 0,
					toPush: scan?.plan.actions.length ?? 0,
				};
			}),
			queued: [],
			scanning: null,
		}),
		sync_scan: (args) => scanOf(args.get("targetId")),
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
		libsync_inspect: () => ({
			libraryId: "library-booth",
			name: "Booth Library",
			createdAt: NOW - 200 * DAY,
			members: [
				{ name: state.deviceName, lastSeen: NOW - 420, mine: true },
				{ name: "studio-mac", lastSeen: NOW - 2 * DAY, mine: false },
			],
			lastChange: NOW - 2 * DAY,
		}),
		libsync_join: () => {
			state.inLibrary = true;
			return {
				targetId: NAS_TARGET_ID,
				name: "Booth Library",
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
		libsync_home: () =>
			state.inLibrary
				? { kind: "target", targetId: NAS_TARGET_ID, name: "Booth Library" }
				: { kind: "none" },
		libsync_inspect_folder: () => null,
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
			last: { at: NOW - 140, sent: 2, received: 14, error: null },
			hold: state.deleteHold,
		}),
		libsync_set_auto: (args) => {
			state.libraryAuto = args.get("on") === true;
		},
		libsync_sync_now: () => undefined,
		libsync_decide_deletes: () => {
			state.deleteHold = null;
		},
		list_file_removals: () => (state.tracks.length > 0 ? state.fileRemovals : []),
		keep_file_removals: (args) => keepRemovals(state, args.get("audioFps")),
		streamed_songs: () => ({
			count: state.tracks.filter((track) => track.fileState === "streamed").length,
			playable: true,
		}),
		remove_unavailable_streamed_songs: () => 0,
		libsync_leave: (args) => {
			state.inLibrary = false;
			return settleStreamed(state, args.get("streamed"));
		},
		remove_sync_target: (args) => {
			removedTargets.add(args.get("id"));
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
		drive_list: () => [
			{ name: "Music", isDir: true },
			{ name: "Backups", isDir: true },
		],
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
		rekordbox_status: () => (configured() ? REKORDBOX_STATUS : none),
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
		usb_drives: () => (configured() ? USB_DRIVES : []),
		usb_library: () => buildUsbLibrary(state.tracks),
		usb_formats: () => USB_FORMATS,
		usb_backups: () => ({ count: 3, bytes: 18_400_000, latest: "2026-11-15-221530" }),
		usb_delete_backups: () => ({ count: 1, bytes: 6_100_000, latest: "2026-11-15-221530" }),
		usb_export_selection: () => selection("usb"),
		usb_edit_playlists: () => ({ library: buildUsbLibrary(state.tracks), created: null }),
		usb_reset: () => 4,
		usb_export_preview: () => usbDiff(state),
		export_to_usb: () => ({
			copied: 6,
			alreadyThere: 36,
			bytesCopied: 71_200_000,
			analyzed: 6,
			regridded: 0,
			playlists: 4,
			playlistsRemoved: 0,
			songsDeleted: 0,
			bytesFreed: 0,
			libraryTracks: 48,
			backup: "PIONEER/manplay-backup/2026-11-21-101500",
			rekordbox: true,
			deviceLibrary: true,
			oneLibrary: true,
			oneLibraryError: null,
			seratoCrates: 3,
			seratoCratesRemoved: 0,
			seratoError: null,
			virtualDjLists: null,
			virtualDjListsRemoved: 0,
			virtualDjError: null,
			gemini: null,
			geminiError: null,
			playlistFolders: null,
			playlistFoldersError: null,
			failed: [],
		}),
	};
}

function usbDiff(state: State) {
	const song = (track: Track) => ({
		title: track.title,
		artist: track.artist,
		album: track.album,
		bpm: track.bpm,
		key: track.key,
		durationSecs: Math.round((track.durationMs ?? 0) / 1000),
		trackId: track.id,
		file: null,
	});
	const incoming = state.tracks.slice(42, 48).map(song);
	const leaving = state.tracks.slice(0, 2).map(song);
	return {
		playlists: [
			{
				name: "Friday Warm-up",
				change: "updated",
				songs: 18,
				added: incoming.slice(0, 2),
				removed: leaving.slice(0, 1),
				tracks: state.tracks.slice(2, 20).map(song),
			},
			{
				name: "Peak Time",
				change: "unchanged",
				songs: 22,
				added: [],
				removed: [],
				tracks: state.tracks.slice(14, 36).map(song),
			},
			{
				name: "New This Month",
				change: "added",
				songs: 4,
				added: incoming.slice(2),
				removed: [],
				tracks: incoming.slice(2),
			},
		],
		copy: incoming,
		copyBytes: 71_200_000,
		delete: leaving,
		deleteBytes: 19_800_000,
	};
}

function importCommands(state: State): Record<string, Command> {
	const configured = () => state.tracks.length > 0;
	// Added and removed folders, so the list shows the change.
	let folders = [...IMPORT_FOLDERS];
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
		import_scan: buildImportScan,
		import_cached: () => (configured() ? buildImportScan() : null),
		import_run: () => ({ imported: 0, images: 0, converted: [], covers: 0, failed: [] }),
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
		picker_read_image: () =>
			Uint8Array.from(atob(ONE_PIXEL_PNG), (character) => character.charCodeAt(0)).buffer,
	};
}

/** What the app's plugins answer. */
function pluginCommands(): Record<string, Command> {
	return {
		"plugin:app|version": () => "0.1.0",
		"plugin:updater|check": () => null,
	};
}

export interface FakeBackend {
	/** Answers one command; `handled` is false when nothing in the harness knows it. */
	run: (command: string, args: Record<string, unknown>) => { handled: boolean; result: unknown };
	/** Whether the harness has an answer for a command, without running it. */
	knows: (command: string) => boolean;
	trackByPath: (path: string) => Track | undefined;
	trackById: (id: number) => Track | undefined;
}

/** Commands that only change something the harness does not model: they succeed and do nothing. */
const ACCEPTED = new Set([
	"cancel_analysis",
	"dismiss_carry",
	"remove_missing_now",
	"update_sync_target",
	"jellyfin_forget",
	"dismiss_sync_runs",
	"dismiss_activity",
	"sync_rescan",
	"share_item",
	"make_private",
	"restore_deleted",
	"resolve_clash",
	"fs_reveal",
	"open_privacy_settings",
	"audit_place",
	"tag_value_create",
	"import_trash",
	"import_update_folder",
	"usb_eject",
	"usb_reveal",
	"set_track_cues",
	"plugin:process|restart",
]);

export function createFakeBackend(scenario: Scenario): FakeBackend {
	const state = createState(scenario);
	const commands: Record<string, Command> = {
		...libraryCommands(state),
		...analysisCommands(state),
		...playlistCommands(state),
		...tagCommands(state),
		...jellyfinCommands(state),
		...syncCommands(state),
		...exportCommands(state),
		...importCommands(state),
		...pickerCommands(state),
		...pluginCommands(),
	};
	return {
		run: (command, args) => {
			const handler = commands[command];
			if (handler) {
				return { handled: true, result: handler(new Map(Object.entries(args))) ?? null };
			}
			return { handled: ACCEPTED.has(command), result: null };
		},
		knows: (command) => command in commands || ACCEPTED.has(command),
		trackByPath: (path) => state.tracks.find((track) => track.path === path),
		trackById: (id) => state.tracks.find((track) => track.id === id),
	};
}
