import { z } from "zod";
import { REPEATS, type Repeat } from "#/lib/audio-engine.ts";
import { convertFileSrc, invoke, listen } from "#/lib/backend.ts";
import type { Cue, CueEdit } from "#/lib/cues.ts";
import { pickPath } from "#/lib/file-picker.ts";
import {
	type ExportName,
	exportNameSchema,
	type TagIcon,
	tagIconSchema,
} from "#/lib/item-labels.ts";
import { listNames } from "#/lib/names.ts";
import type { ThemeChoice } from "#/lib/theme.ts";
import type { ChapterId } from "#/lib/tutorial.ts";

const int = z.number().int();

// ---- this device -----------------------------------------------------------

/** What this device can do (`device::Device`). */
export const deviceSchema = z.object({
	/** Songs are in a library folder here, or all of them are streamed. */
	songs: z.enum(["folder", "streamed"]),
	/** USB drives are listed by the system, or picked by the person in the system's picker. */
	drives: z.enum(["listed", "picked"]),
	/** The page plays the sound, or the system's player does. */
	player: z.enum(["page", "native"]),
	converts: z.boolean(),
	updatesItself: z.boolean(),
});

export type Device = z.infer<typeof deviceSchema>;

export async function thisDevice(): Promise<Device> {
	return deviceSchema.parse(await invoke("device"));
}

/** How many of this device's edits the shared library does not have yet. */
export async function unsentChanges(): Promise<number> {
	return int.parse(await invoke("unsent_changes"));
}

/** Opens an address in the app it belongs to; false when no app takes it. Phones only. */
export async function openInApp(url: string): Promise<boolean> {
	return z.boolean().parse(await invoke("phone_open_url", { url }));
}

/** The page has something to show, so the phone's launch screen goes. Nothing on a computer. */
export async function phonePageShown(): Promise<void> {
	await invoke("phone_page_shown");
}

/** What a tap under the finger means (`phone_feel::Feel`). */
export type Feel = "press" | "tick" | "done" | "failed";

/** A tap the finger feels. Nothing on a computer. */
export async function phoneHaptic(feel: Feel): Promise<void> {
	await invoke("phone_haptic", { feel });
}

/** Puts the phone's status bar and keyboard on the app's theme. Nothing on a computer. */
export async function phoneSetTheme(theme: ThemeChoice): Promise<void> {
	await invoke("phone_set_theme", { theme });
}

// ---- the system's player ---------------------------------------------------

/** How the system's player stands (`player::PlayerState`). */
export const playerStateSchema = z.object({
	/** The songs in the queue, by track id. */
	queue: z.array(int),
	index: int.nonnegative(),
	playing: z.boolean(),
	position: z.number(),
	duration: z.number(),
	error: z.string().nullable(),
	/** Another value for each song loaded. */
	key: int.nullable(),
	repeat: z.enum(REPEATS),
});

export type SystemPlayerState = z.infer<typeof playerStateSchema>;

/**
 * The play queue as it was left, to put back at launch: in localStorage on a computer, from
 * `player::session` on an iPhone.
 */
export const storedQueueSchema = z.object({
	/** The queue's songs in the order they play, shuffled or not. */
	ids: z.array(int),
	/** The loaded song's place in `ids`. */
	index: int.nonnegative(),
	/** The queue before shuffle mixed it, to put it back; null when not shuffled. */
	source: z.array(int).nullable(),
});
export type StoredQueue = z.infer<typeof storedQueueSchema>;

/** Where in its song the player was left; it names the song so it never lands on another one. */
export const storedPositionSchema = z.object({
	id: int,
	seconds: z.number().nonnegative(),
});
export type StoredPosition = z.infer<typeof storedPositionSchema>;

/** What the iPhone remembered of its player (`player::session::Stored`); a position that cannot be
 * read is left out. */
const storedSessionSchema = z.object({
	queue: storedQueueSchema,
	position: storedPositionSchema.nullable().catch(null),
});
export type StoredSession = z.infer<typeof storedSessionSchema>;

/** What the system's player needs of each song (`player::QueuedSong`). */
function queuedSongs(queue: readonly Track[]) {
	return queue.map(({ id, path, title, artist, album, durationMs, fileState }) => ({
		id,
		path,
		title,
		// Only shown, on the lock screen.
		artist: listNames(artist),
		album,
		durationMs,
		fileState,
	}));
}

/** The system's player, on a device whose page does not play the sound itself. */
export const systemPlayer = {
	play: async (queue: readonly Track[], index: number, at: number, play: boolean) => {
		await invoke("player_play", { queue: queuedSongs(queue), index, at, play });
	},
	setQueue: async (queue: readonly Track[], index: number) => {
		await invoke("player_set_queue", { queue: queuedSongs(queue), index });
	},
	next: async () => {
		await invoke("player_next");
	},
	previous: async () => {
		await invoke("player_previous");
	},
	resume: async () => {
		await invoke("player_resume");
	},
	pause: async () => {
		await invoke("player_pause");
	},
	seek: async (to: number) => {
		await invoke("player_seek", { to });
	},
	setRepeat: async (repeat: Repeat) => {
		await invoke("player_set_repeat", { repeat });
	},
	state: async (): Promise<SystemPlayerState> =>
		playerStateSchema.parse(await invoke("player_state")),
	/** The queue and position remembered at the last run; null when nothing was playing. */
	session: async (): Promise<StoredSession | null> =>
		storedSessionSchema.nullable().parse(await invoke("player_session")),
	/** Remembers the queue before shuffle, by song id; null when not shuffled. */
	setSource: async (source: readonly number[] | null) => {
		await invoke("player_set_source", { source });
	},
	onState: (handler: (state: SystemPlayerState) => void): Promise<() => void> =>
		listen("player-state", (e) => {
			const parsed = playerStateSchema.safeParse(e.payload);
			if (parsed.success) {
				handler(parsed.data);
			}
		}),
} as const;

// ---- tracks ---------------------------------------------------------------

/** Whether a song's file is in the library folder or the song plays from the shared library's
 * destination (`db::FileState`). */
export const fileStateSchema = z.enum(["here", "streamed"]);
export type FileState = z.infer<typeof fileStateSchema>;

const trackSchema = z.object({
	id: int,
	path: z.string(),
	artist: z.string(),
	album: z.string(),
	title: z.string(),
	size: int,
	tags: z.array(z.string()),
	syncedCount: int,
	durationMs: int.nullable(),
	bitrate: int.nullable(),
	sampleRate: int.nullable(),
	/** Detected tempo, else the one in the file's tags. */
	bpm: z.number().nullable(),
	/** Detected key in rekordbox spelling ("Am", "F#"), else the one in the file's tags. */
	key: z.string().nullable(),
	/** BPM and key detection has run on this audio (whether or not it found them). */
	analyzed: z.boolean(),
	/** BPM, key, genre, label, ... as stored in the file (see `LISTED` in `src-tauri/src/tags.rs`). */
	fields: z.record(z.string(), z.string()),
	/** Which of BPM, key and beat grid were set by hand; re-analysis keeps them unless told not to. */
	edited: z.object({ bpm: z.boolean(), key: z.boolean(), grid: z.boolean() }),
	/** Unix seconds the song came into the library. */
	addedAt: int,
	fileState: fileStateSchema,
	/** A streamed song whose file stays on a device that has no library folder. */
	kept: z.boolean().default(false),
});

export type Track = z.infer<typeof trackSchema>;

export async function listTracks(): Promise<Track[]> {
	return z.array(trackSchema).parse(await invoke("list_tracks"));
}

// ---- BPM and key analysis ------------------------------------------------

const fileFailureSchema = z.object({ path: z.string(), error: z.string() });

export type FileFailure = z.infer<typeof fileFailureSchema>;

const tagWriteReportSchema = z.object({
	written: int,
	/** Files whose tags already held these values. */
	unchanged: int,
	failed: z.array(fileFailureSchema),
});

export type TagWriteReport = z.infer<typeof tagWriteReportSchema>;

const analysisReportSchema = z.object({
	analyzed: int,
	failed: int,
	cancelled: int,
	/** Set when the results were also written into file tags. */
	tags: tagWriteReportSchema.nullable(),
});

export type AnalysisReport = z.infer<typeof analysisReportSchema>;

/** Key notation in file tags: musical (`Am`) or Camelot (`8A`). A library-wide setting. */
const keyFormatSchema = z.enum(["musical", "camelot"]);

/**
 * How analysis results are written; they always go into the files' tags too. Inside a shared
 * library both are the library's, for everyone in it (`libsync/settings.rs`).
 */
const analysisSettingsSchema = z.object({
	/** Key notation in the tags. */
	keyFormat: keyFormatSchema,
	/** Re-analysing replaces BPM, key and beat grids set by hand. */
	replaceEdits: z.boolean(),
});

export type AnalysisSettings = z.infer<typeof analysisSettingsSchema>;

export async function analysisSettings(): Promise<AnalysisSettings> {
	return analysisSettingsSchema.parse(await invoke("analysis_settings"));
}

export async function setAnalysisSettings(settings: AnalysisSettings): Promise<void> {
	await invoke("set_analysis_settings", { settings });
}

/** Songs whose analysis failed, and why. */
export async function analysisFailures(): Promise<FileFailure[]> {
	return z.array(fileFailureSchema).parse(await invoke("analysis_failures"));
}

/** Writes every saved BPM and key result into the files' tags now. */
export async function saveAnalysisToFiles(): Promise<TagWriteReport> {
	return tagWriteReportSchema.parse(await invoke("save_analysis_to_files"));
}

/**
 * Detects BPM and key for `trackIds` (every track when omitted). Without `force`, audio that
 * was analyzed before is skipped.
 */
/** `replaceEdits` overrides the setting for this run: `true` discards values set by hand. */
export async function analyzeTracks(
	trackIds?: number[],
	force = false,
	replaceEdits?: boolean,
): Promise<AnalysisReport> {
	return analysisReportSchema.parse(
		await invoke("analyze_tracks", {
			trackIds: trackIds ?? null,
			force,
			replaceEdits: replaceEdits ?? null,
		}),
	);
}

/**
 * Sets one song's BPM and/or key by hand ("" clears): kept over the detected value and written
 * into the file's tags. The key may be typed as Camelot, Open Key or a note name.
 */
export async function setTempoKey(
	trackId: number,
	edit: { bpm?: string; key?: string },
): Promise<FixReport> {
	return fixReportSchema.parse(
		await invoke("set_tempo_key", { trackId, bpm: edit.bpm ?? null, key: edit.key ?? null }),
	);
}

/** Stops the running analysis after the files being read now. */
export async function cancelAnalysis(): Promise<void> {
	await invoke("cancel_analysis");
}

/** Whether an analysis is running, whoever started it (the page or the background). */
export async function isAnalyzing(): Promise<boolean> {
	return z.boolean().parse(await invoke("is_analyzing"));
}

/** Subscribes to the end of every analysis run, including background ones. */
export function onAnalysisFinished(handler: () => void): Promise<() => void> {
	return listen("analysis-finished", () => handler());
}

export const analysisProgressSchema = z.object({
	phase: z.enum(["analyzing", "saving"]),
	done: int,
	total: int,
	/** Songs that could not be analysed or saved so far. */
	failed: int,
	/** While analysing, the file just finished; while saving, the file being written. */
	current: z.string().nullable(),
});

export type AnalysisProgress = z.infer<typeof analysisProgressSchema>;

/** Subscribes to analysis progress; returns an unsubscribe function. */
export function onAnalysisProgress(handler: (p: AnalysisProgress) => void): Promise<() => void> {
	return listen("analysis-progress", (e) => {
		const parsed = analysisProgressSchema.safeParse(e.payload);
		if (parsed.success) {
			handler(parsed.data);
		}
	});
}

/** Prompts for a folder and scans it. Returns the number of tracks found, or null if cancelled. */
export async function pickAndScan(): Promise<number | null> {
	const root = await pickPath({
		kind: "folder",
		purpose: "library",
		title: "Choose your music folder",
		confirmLabel: "Use this folder",
	});
	if (root === null) {
		return null;
	}
	return int.parse(await invoke("scan_library", { root }));
}

export const rescannedSchema = z.object({
	songs: int,
	/** False only when nothing `listTracks` answers changed since it was last read. */
	songsChanged: z.boolean(),
});

export type Rescanned = z.infer<typeof rescannedSchema>;

/**
 * Rescans the remembered library folder. Returns null when no folder has been chosen yet.
 * By default only files that are new or changed (by size or modification time) are read; `full`
 * reads every file again.
 */
export async function rescanLibrary(full = false): Promise<Rescanned | null> {
	return rescannedSchema.nullable().parse(await invoke("rescan_library", { full }));
}

/** Backs up, clears the track table and rescans. Returns null when no folder has been chosen. */
export async function resetLibrary(): Promise<number | null> {
	return int.nullable().parse(await invoke("reset_library"));
}

export async function getLibraryRoot(): Promise<string | null> {
	return z
		.string()
		.nullable()
		.parse(await invoke("get_library_root"));
}

const libraryStatusSchema = z.object({ missing: int, graceDays: int });

export type LibraryStatus = z.infer<typeof libraryStatusSchema>;

export async function libraryStatus(): Promise<LibraryStatus> {
	return libraryStatusSchema.parse(await invoke("library_status"));
}

const missingTrackSchema = z.object({
	id: int,
	path: z.string(),
	title: z.string(),
	artist: z.string(),
	album: z.string(),
	/** Unix seconds when the track is removed for good. */
	removedAt: int,
});

export type MissingTrack = z.infer<typeof missingTrackSchema>;

/** Tracks whose files are gone from disk. */
export async function listMissing(): Promise<MissingTrack[]> {
	return z.array(missingTrackSchema).parse(await invoke("list_missing"));
}

const duplicateGroupSchema = z.object({
	/** Names the group: its audio fingerprint, or `source:` and the file its songs came from. */
	key: z.string(),
	/**
	 * `sameAudio`: one recording stored more than once; the copies share tags, grid and
	 * playlists. `sameSource`: converted from one file more than once on import; each encode
	 * has its own audio, so each copy keeps its own tags and playlists.
	 */
	kind: z.enum(["sameAudio", "sameSource"]),
	tracks: z.array(
		z.object({
			id: int,
			path: z.string(),
			title: z.string(),
			artist: z.string(),
			album: z.string(),
			size: int,
			/** DJ apps with cue points in this file's own tags, which go with the file. */
			embeddedCues: z.array(z.enum(["serato", "traktor"])),
		}),
	),
});

export type DuplicateGroup = z.infer<typeof duplicateGroupSchema>;

/** Groups of present songs stored more than once: the same audio, or one import source. */
export async function listDuplicates(): Promise<DuplicateGroup[]> {
	return z.array(duplicateGroupSchema).parse(await invoke("list_duplicates"));
}

const trashDuplicatesReportSchema = z.object({
	trashed: z.array(z.string()),
	skipped: z.array(z.object({ path: z.string(), reason: z.string() })),
});
export type TrashDuplicatesReport = z.infer<typeof trashDuplicatesReportSchema>;

/** One song's copies: the one that stays and the ones to move to the Trash. */
export interface TrashGroup {
	keep: string;
	trash: string[];
}

/**
 * Moves the extra copies to the Trash. The backend compares each with the copy being kept, byte
 * for byte unless both were converted from one source, and skips (and reports) any that differ
 * or whose kept copy is gone.
 */
export async function trashDuplicates(groups: TrashGroup[]): Promise<TrashDuplicatesReport> {
	return trashDuplicatesReportSchema.parse(await invoke("trash_duplicates", { groups }));
}

const carryCandidateSchema = z.object({
	oldFp: z.string(),
	trackId: int,
	title: z.string(),
	artist: z.string(),
	path: z.string(),
	oldPath: z.string().nullable(),
	tags: int,
	playlists: int,
	edits: z.boolean(),
});
export type CarryCandidate = z.infer<typeof carryCandidateSchema>;

/** Songs re-encoded under the same name whose old audio still has tags or playlists. */
export async function listCarryCandidates(): Promise<CarryCandidate[]> {
	return z.array(carryCandidateSchema).parse(await invoke("list_carry_candidates"));
}

/** Moves tags, playlist places and hand-set tempo from the old audio to the song's new audio. */
export async function carryOver(oldFp: string, trackId: number) {
	return z
		.object({ tags: int, playlists: int, edits: int })
		.parse(await invoke("carry_over", { oldFp, trackId }));
}

/** Leaves the old audio's tags and playlists where they are. */
export async function dismissCarry(oldFp: string): Promise<void> {
	await invoke("dismiss_carry", { oldFp });
}

/** Ends the grace period for missing tracks; the next sync removes their remote copies. */
export async function removeMissingNow(): Promise<void> {
	await invoke("remove_missing_now");
}

/** URL of the album artwork thumbnail for a track (404s when there is none). */
export function artUrl(trackId: number): string {
	return convertFileSrc(String(trackId), "art");
}

/** Artwork for a file or folder in the library (a folder uses the first track inside it). */
export function pathArtUrl(path: string): string {
	return convertFileSrc(path, "art");
}

const REMOTE_PREFIX = "remote:";

/** The player's name for a file on a destination: `remote:<destination id>/<folder>/<file>`. */
export function remoteTrackPath(targetId: number, rel: readonly string[]): string {
	return `${REMOTE_PREFIX}${[String(targetId), ...rel].join("/")}`;
}

/** What the URLs of the server the player loads songs from start with, on Linux: the webview
 * there plays nothing from the app's own schemes. `null` everywhere else. Asked once. */
let localAudio: Promise<string | null> | null = null;
function localAudioBase(): Promise<string | null> {
	localAudio ??= invoke("local_audio_base").then((base) => z.string().nullable().parse(base));
	return localAudio;
}

/** URL the webview can stream audio from; destination files stream through the `remote` scheme. */
export function audioUrl(path: string): string {
	return path.startsWith(REMOTE_PREFIX)
		? convertFileSrc(path.slice(REMOTE_PREFIX.length), "remote")
		: convertFileSrc(path);
}

/** Extensions that may hold audio the Windows webview cannot decode (AIFF, ALAC). */
const MAYBE_UNPLAYABLE = /\.(aif|aiff|aifc|m4a|mp4|alac)$/i;

/** {@link audioUrl}, except for AIFF and ALAC songs on Windows (WebView2 has no decoder for
 * them): those stream through `pcm://`, which decodes them as they play. On Linux every song
 * comes from the server on this computer instead ({@link localAudioBase}). */
export async function playableUrl(path: string): Promise<string> {
	const remote = path.startsWith(REMOTE_PREFIX);
	const decode =
		!remote &&
		MAYBE_UNPLAYABLE.test(path) &&
		(await invoke<boolean>("playback_needs_decoding", { path }));
	const base = await localAudioBase();
	if (base !== null) {
		// The same three sources, from the server on this computer.
		return remote
			? `${base}/remote/${encodeURIComponent(path.slice(REMOTE_PREFIX.length))}`
			: `${base}/${decode ? "pcm" : "file"}/${encodeURIComponent(path)}`;
	}
	return decode ? convertFileSrc(path, "pcm") : audioUrl(path);
}

/** URL the player loads `track` from: its file, or the destination when it is streamed. */
export async function trackUrl(track: Pick<Track, "id" | "path" | "fileState">): Promise<string> {
	if (track.fileState === "here") {
		return playableUrl(track.path);
	}
	return playableUrl(z.string().parse(await invoke("stream_source", { trackId: track.id })));
}

/** Starts fetching a streamed song into the stream cache ahead of playing it. */
export async function streamPrefetch(trackId: number): Promise<void> {
	await invoke("stream_prefetch", { trackId });
}

/** How full the stream cache is and how big it may grow, in bytes (`stream_cache::Usage`). */
export const streamCacheUsageSchema = z.object({
	used: int.nonnegative(),
	limit: int.positive(),
});
export type StreamCacheUsage = z.infer<typeof streamCacheUsageSchema>;

/** One GB as sizes are shown (`formatBytes`), and the stream cache sizes the backend takes
 * (`stream_cache::MIN_LIMIT`, `MAX_LIMIT`). */
export const GB = 1024 * 1024 * 1024;
export const STREAM_CACHE_MIN_BYTES = GB;
export const STREAM_CACHE_MAX_BYTES = 1024 * GB;

export async function streamCacheUsage(): Promise<StreamCacheUsage> {
	return streamCacheUsageSchema.parse(await invoke("stream_cache_usage"));
}

export async function setStreamCacheLimit(bytes: number): Promise<StreamCacheUsage> {
	return streamCacheUsageSchema.parse(await invoke("set_stream_cache_limit", { bytes }));
}

export async function emptyStreamCache(): Promise<StreamCacheUsage> {
	return streamCacheUsageSchema.parse(await invoke("empty_stream_cache"));
}

/** Keeps these streamed songs on this device: their files download now and stay. */
export async function keepSongs(trackIds: readonly number[]): Promise<void> {
	await invoke("keep_songs", { trackIds });
}

/** Keeps a playlist's songs on this device, later ones too, or stops (files already here stay). */
export async function setPlaylistKept(playlistId: number, kept: boolean): Promise<void> {
	await invoke("set_playlist_kept", { playlistId, kept });
}

/** What Stream only did (`StreamOnlyReport` in `lib.rs`). */
export const streamOnlyReportSchema = z.object({
	streamed: int.nonnegative(),
	keptByPlaylist: int.nonnegative(),
	notOnDestination: int.nonnegative(),
});
export type StreamOnlyReport = z.infer<typeof streamOnlyReportSchema>;

/** Moves these kept songs' files to the trash; the songs stay in the library and stream. */
export async function streamOnly(trackIds: readonly number[]): Promise<StreamOnlyReport> {
	return streamOnlyReportSchema.parse(await invoke("stream_only", { trackIds }));
}

/** What becomes of songs other devices add to the shared library (`streamed::NewSongs`). */
export const newSongsSchema = z.enum(["stream", "download"]);
export type NewSongs = z.infer<typeof newSongsSchema>;

export async function newSharedSongs(): Promise<NewSongs> {
	return newSongsSchema.parse(await invoke("new_shared_songs"));
}

export async function setNewSharedSongs(choice: NewSongs): Promise<void> {
	await invoke("set_new_shared_songs", { choice });
}

// ---- playlists ------------------------------------------------------------

/** Whether an item is shared with everyone on the destination or stays on this device. */
const scopeSchema = z.enum(["shared", "local"]);

export type Scope = z.infer<typeof scopeSchema>;

export { type ExportName, exportNameSchema, type TagIcon, tagIconSchema };

/** What the sidebar knows about a tag, playlist or smart playlist beyond its name. */
const sharingFields = {
	scope: scopeSchema,
	/** Hidden on this device only. */
	hidden: z.boolean(),
	/** Shown under a held name because another item has the name (see Clashes). */
	held: z.boolean(),
	/** The name it is exported as, when not its own. */
	exportName: exportNameSchema.nullable(),
};

const playlistSchema = z.object({
	id: int,
	name: z.string(),
	trackCount: int,
	...sharingFields,
	/** Its songs are kept on this device instead of streamed, the ones added later too. */
	kept: z.boolean(),
});

export type Playlist = z.infer<typeof playlistSchema>;

export async function listPlaylists(): Promise<Playlist[]> {
	return z.array(playlistSchema).parse(await invoke("list_playlists"));
}

/** A new empty playlist; without `scope` it gets the library default. */
export async function createPlaylist(name: string, scope?: Scope): Promise<number> {
	return int.parse(await invoke("create_playlist", { name, scope: scope ?? null }));
}

export async function renamePlaylist(id: number, name: string): Promise<void> {
	await invoke("rename_playlist", { id, name });
}

export async function deletePlaylist(id: number): Promise<void> {
	await invoke("delete_playlist", { id });
}

export async function addToPlaylist(playlistId: number, trackIds: number[]): Promise<void> {
	await invoke("add_to_playlist", { playlistId, trackIds });
}

export async function removeFromPlaylist(playlistId: number, trackId: number): Promise<void> {
	await invoke("remove_from_playlist", { playlistId, trackId });
}

/** The ids of the playlists that hold every one of the songs (another copy of the audio counts). */
/** Puts the songs, in the order given, right after `after` in the playlist; first when it is `null`. */
export async function moveInPlaylist(
	playlistId: number,
	trackIds: readonly number[],
	after: number | null,
): Promise<void> {
	await invoke("move_in_playlist", { playlistId, trackIds, after });
}

export async function playlistsHolding(trackIds: readonly number[]): Promise<number[]> {
	return z.array(int).parse(await invoke("playlists_holding", { trackIds }));
}

export async function playlistTracks(playlistId: number): Promise<Track[]> {
	return z.array(trackSchema).parse(await invoke("playlist_tracks", { playlistId }));
}

// ---- tags -----------------------------------------------------------------

const tagSchema = z.object({
	id: int,
	name: z.string(),
	trackCount: int,
	...sharingFields,
	/** Shown in place of the name; `null` when the tag has none, or one this build cannot draw. */
	icon: tagIconSchema.nullable().catch(null),
	/** A song takes one of its subtags at a time: adding one takes the others off. */
	oneOf: z.boolean(),
});

export type Tag = z.infer<typeof tagSchema>;

export async function listTags(): Promise<Tag[]> {
	return z.array(tagSchema).parse(await invoke("list_tags"));
}

/** A new empty tag, shared or only on this device; without `scope` it gets the library default. */
export async function createTag(name: string, scope?: Scope): Promise<void> {
	await invoke("create_tag", { name, scope: scope ?? null });
}

/** The scope new tags and playlists get. */
export async function getDefaultScope(): Promise<Scope> {
	return scopeSchema.parse(await invoke("default_scope"));
}

export async function setDefaultScope(scope: Scope): Promise<void> {
	await invoke("set_default_scope", { scope });
}

/** A tag a song lost because it took another subtag of a one-of tag. */
const takenOffSchema = z.object({ name: z.string(), trackId: int });

export type TakenOff = z.infer<typeof takenOffSchema>;

/**
 * Tags songs, making the tag when it is new. Under a one-of tag they lose the other subtags,
 * which come back as the result; `keepOthers` takes nothing off (to put tags back in an undo).
 */
export async function tagTracks(
	name: string,
	trackIds: number[],
	{ keepOthers = false }: { keepOthers?: boolean } = {},
): Promise<TakenOff[]> {
	return z
		.array(takenOffSchema)
		.parse((await invoke("tag_tracks", { name, trackIds, keepOthers })) ?? []);
}

/** Makes a tag's subtags one-of (a song takes one at a time), or ordinary again. */
export async function setTagOneOf(id: number, on: boolean): Promise<void> {
	await invoke("set_tag_one_of", { id, on });
}

export async function untagTrack(name: string, trackId: number): Promise<void> {
	await invoke("untag_track", { name, trackId });
}

/** Moves every track of the library tags in `from` to `to` (created if needed); `null` deletes them. */
export async function migrateLibraryTags(from: string[], to: string | null): Promise<void> {
	await invoke("migrate_library_tags", { from, to });
}

export async function deleteTag(id: number): Promise<void> {
	await invoke("delete_tag", { id });
}

// ---- tailscale / taildrive ------------------------------------------------

const machineSchema = z.object({
	name: z.string(),
	hostName: z.string(),
	os: z.string(),
	online: z.boolean(),
	isSelf: z.boolean(),
});

const statusSchema = z.object({ tailnet: z.string(), machines: z.array(machineSchema) });

export type Machine = z.infer<typeof machineSchema>;

export async function tailscaleStatus() {
	return statusSchema.parse(await invoke("tailscale_status"));
}

const entrySchema = z.object({ name: z.string(), isDir: z.boolean() });

export async function driveList(tailnet: string, machine: string, path: string[]) {
	return z.array(entrySchema).parse(await invoke("drive_list", { tailnet, machine, path }));
}

// ---- sync -----------------------------------------------------------------

const newTargetSchema = z.object({
	tailnet: z.string(),
	machine: z.string(),
	path: z.array(z.string()),
});

export type NewTarget = z.infer<typeof newTargetSchema>;

/** What a destination is for: this device's shared library, or a copy of its songs only. */
const targetRoleSchema = z.enum(["remoteLibrary", "backup"]);

export type TargetRole = z.infer<typeof targetRoleSchema>;

/** The service a destination is on, with what names it there (`db::TargetService`). */
const targetServiceSchema = z.discriminatedUnion("kind", [
	z.object({ kind: z.literal("tailscale"), tailnet: z.string(), machine: z.string() }),
	z.object({ kind: z.literal("r2"), account: z.string(), bucket: z.string() }),
]);

export type TargetService = z.infer<typeof targetServiceSchema>;

export const targetSchema = newTargetSchema.extend({
	id: int,
	service: targetServiceSchema,
	syncedTracks: int,
	/** `null` until the user said what the destination is for: nothing runs on it before. */
	role: targetRoleSchema.nullable(),
	/** The shared library's name, once known, on the Remote Library. */
	libraryName: z.string().nullable(),
});

export type SyncTarget = z.infer<typeof targetSchema>;

export async function listSyncTargets(): Promise<SyncTarget[]> {
	return z.array(targetSchema).parse(await invoke("list_sync_targets"));
}

export async function addSyncTarget(target: NewTarget): Promise<number> {
	return int.parse(await invoke("add_sync_target", { target }));
}

/** A destination as people read it: the machine and its folder. */
export function targetName(target: SyncTarget): string {
	return [target.machine, ...target.path].join(" / ");
}

/**
 * A destination's name in lists: a Tailscale folder by its own folder name (the machine may hold
 * several), an R2 bucket by its bucket name.
 */
export function targetShortName(target: SyncTarget): string {
	switch (target.service.kind) {
		case "r2":
			return target.service.bucket;
		case "tailscale":
			return target.path.at(-1) ?? target.service.machine;
	}
}

export interface NewR2Target {
	account: string;
	bucket: string;
	prefix: string;
	keyId: string;
	secret: string;
}

export async function addR2Target(t: NewR2Target): Promise<number> {
	return int.parse(await invoke("add_r2_target", { ...t }));
}

/** Changes a destination's folder; for R2 also its access key (blank secret keeps the stored one). */
export async function updateSyncTarget(t: {
	id: number;
	path: string[];
	keyId?: string | undefined;
	secret?: string | undefined;
}): Promise<void> {
	await invoke("update_sync_target", {
		id: t.id,
		path: t.path,
		keyId: t.keyId ?? null,
		secret: t.secret ?? null,
	});
}

const deleteHoldSchema = z.object({
	/** How many tags, playlists and smart playlists would be deleted here. */
	count: int,
	/** The members who deleted them, by name. */
	by: z.array(z.string()),
	/** The first few of their names. */
	names: z.array(z.string()),
	/** Unix seconds. */
	at: int,
});

/** Deletions another device made that are not applied here until the user decides. */
export type DeleteHold = z.infer<typeof deleteHoldSchema>;

const libraryOutcomeSchema = z.object({
	targetId: int,
	name: z.string(),
	sent: int,
	received: int,
	unreadable: int,
	held: int,
	clockWrong: z.boolean(),
	newDeviceId: z.boolean(),
	deleteHold: deleteHoldSchema.nullable(),
	error: z.string().nullable(),
});
export type LibraryOutcome = z.infer<typeof libraryOutcomeSchema>;

const waveformProgressSchema = z.object({
	phase: z.enum(["upload", "download", "done"]),
	done: int,
	total: int,
});

/** Where the waveform transfer after a sync is. */
export type WaveformProgress = z.infer<typeof waveformProgressSchema>;

/** Calls `onProgress` as waveforms go up and come down after a sync. Returns the unsubscribe. */
export function onWaveformProgress(onProgress: (p: WaveformProgress) => void) {
	return listen("waveform-progress", (e) => onProgress(waveformProgressSchema.parse(e.payload)));
}

export const songFetchProgressSchema = z.object({
	done: int,
	total: int,
	/** Songs that could not be downloaded so far. */
	failed: int,
	/** The song coming down now, as its path below the library folder. */
	current: z.string().nullable(),
});

/** How far the download of songs other devices added is; a `total` of 0 says none is running. */
export type SongFetchProgress = z.infer<typeof songFetchProgressSchema>;

/** Calls `onProgress` as songs other devices added come down after a sync. Returns the unsubscribe. */
export function onSongFetchProgress(onProgress: (p: SongFetchProgress) => void) {
	return listen("song-fetch-progress", (e) => onProgress(songFetchProgressSchema.parse(e.payload)));
}

/**
 * Sends this device's library edits to the destinations that share them and applies
 * everyone else's. Run before the files.
 */
export async function libsyncRun(targetIds: number[]): Promise<LibraryOutcome[]> {
	return z.array(libraryOutcomeSchema).parse(await invoke("libsync_run", { targetIds }));
}

const foundLibrarySchema = z.object({
	libraryId: z.string(),
	name: z.string(),
	createdAt: int,
	members: z.array(z.object({ name: z.string(), lastSeen: int, mine: z.boolean() })),
	/** When a member last synced (Unix seconds). */
	lastChange: int.nullable(),
});
export type FoundLibrary = z.infer<typeof foundLibrarySchema>;

/** What a destination holds: a shared library with its members, or null. Writes nothing. */
export async function libsyncInspect(targetId: number): Promise<FoundLibrary | null> {
	return foundLibrarySchema.nullable().parse(await invoke("libsync_inspect", { targetId }));
}

/**
 * What happens to what this device has when it joins: `merge` shares it (same names become
 * clashes), `keepLocal` makes it local, `start` begins a library there.
 */
export type JoinChoice = "merge" | "keepLocal" | "start";

/** Joins (or starts) the shared library on a destination and syncs it once. */
export async function libsyncJoin(targetId: number, choice: JoinChoice): Promise<LibraryOutcome> {
	return libraryOutcomeSchema.parse(await invoke("libsync_join", { targetId, choice }));
}

const runSummarySchema = z.object({
	sent: int,
	received: int,
	unreadable: int,
	held: int,
	clockWrong: z.boolean(),
	newDeviceId: z.boolean(),
	deleteHold: deleteHoldSchema.nullable(),
	error: z.string().nullable(),
});
/** What one sync of library data did. */
export type RunSummary = z.infer<typeof runSummarySchema>;

const libraryHomeSchema = z.discriminatedUnion("kind", [
	z.object({ kind: z.literal("none") }),
	z.object({ kind: z.literal("target"), targetId: int, name: z.string().nullable() }),
	z.object({ kind: z.literal("folder"), root: z.string(), name: z.string().nullable() }),
]);
/** Where this device's shared library is kept: nowhere, on a destination, or in the library folder. */
export type LibraryHome = z.infer<typeof libraryHomeSchema>;

export async function libsyncHome(): Promise<LibraryHome> {
	return libraryHomeSchema.parse(await invoke("libsync_home"));
}

/** Renames the shared library for everyone in it; returns the name now in use. */
export async function libsyncRename(name: string): Promise<string> {
	return z
		.string()
		.min(1)
		.parse(await invoke("libsync_rename", { name }));
}

/** What the library folder holds: a shared library other computers keep there, or null. */
export async function libsyncInspectFolder(): Promise<FoundLibrary | null> {
	return foundLibrarySchema.nullable().parse(await invoke("libsync_inspect_folder"));
}

/** Joins (or starts) the shared library in the library folder and syncs it once. */
export async function libsyncJoinFolder(choice: JoinChoice): Promise<RunSummary> {
	return runSummarySchema.parse(await invoke("libsync_join_folder", { choice }));
}

const lastLibrarySyncSchema = z.object({
	/** Unix seconds. */
	at: int,
	sent: int,
	received: int,
	/** Songs that left this device because they were removed from the library. */
	songsGone: int,
	error: z.string().nullable(),
});

/** How the shared library's last sync went. */
export type LastLibrarySync = z.infer<typeof lastLibrarySyncSchema>;

const librarySyncStatusSchema = z.object({
	/** Whether the shared library syncs on its own. */
	auto: z.boolean(),
	last: lastLibrarySyncSchema.nullable(),
	hold: deleteHoldSchema.nullable(),
});

/** The shared library's syncing: on its own or not, how the last one went, what it holds back. */
export type LibrarySyncStatus = z.infer<typeof librarySyncStatusSchema>;

export async function libsyncStatus(): Promise<LibrarySyncStatus> {
	return librarySyncStatusSchema.parse(await invoke("libsync_status"));
}

/** Switches the shared library's own syncing on or off. */
export async function libsyncSetAuto(on: boolean): Promise<void> {
	await invoke("libsync_set_auto", { on });
}

/** Asks for a sync of the shared library now. It runs in the background: see `onLibrarySynced`. */
export async function libsyncSyncNow(): Promise<void> {
	await invoke("libsync_sync_now");
}

/** `apply` lets held deletions through; `keep` restores the items for everyone. */
export type DeleteDecision = "apply" | "keep";

/** Settles the deletions a sync held back; the sync that carries it out starts at once. */
export async function libsyncDecideDeletes(choice: DeleteDecision): Promise<void> {
	await invoke("libsync_decide_deletes", { choice });
}

/** Calls `handler` after every sync of the shared library, whoever started it. */
export function onLibrarySynced(handler: (last: LastLibrarySync) => void) {
	return listen("libsync-synced", (e) => handler(lastLibrarySyncSchema.parse(e.payload)));
}

const libraryChangeSchema = z.object({
	kind: z.enum([
		"tag",
		"playlist",
		"smart_playlist",
		"smart_folder",
		"analysis",
		"cues",
		"tag_custom",
		"song_tags",
		"covers",
		"songs_moved",
		"songs_added",
		"library_setting",
		"ignored_paths",
	]),
	/** The item's name now, or a library setting's; empty for `analysis` and `tag_custom`. */
	name: z.string(),
	/** Whether the sync made the item, removed it or brought it back. */
	standing: z.enum(["existing", "created", "deleted", "restored"]),
	renamedFrom: z.string().nullable(),
	mergedInto: z.string().nullable(),
	rulesChanged: z.boolean(),
	iconChanged: z.boolean(),
	oneOfChanged: z.boolean(),
	exportNameChanged: z.boolean(),
	/** How a smart playlist is named changed: generated, a template, by hand, icons. */
	namingChanged: z.boolean(),
	/** A smart playlist or a folder was put in another folder, or elsewhere in the one it is in. */
	moved: z.boolean(),
	/** What a "Group by" folder groups by changed. */
	groupByChanged: z.boolean(),
	songsAdded: int,
	songsRemoved: int,
	songsMoved: int,
	/** `analysis`, `cues`: songs changed. `tag_custom`: values added or removed. */
	count: int,
});

/** What one sync did to one item, or to the analysis or Tag Database values as a whole. */
export type LibraryChange = z.infer<typeof libraryChangeSchema>;

const libraryChangeBatchSchema = z.object({
	id: int,
	/** Unix seconds. */
	at: int,
	by: z.array(z.string()),
	changes: z.array(libraryChangeSchema),
	undone: z.boolean(),
});

/** One sync's worth of other devices' edits. */
export type LibraryChangeBatch = z.infer<typeof libraryChangeBatchSchema>;

/** What other devices' edits changed here in the last 30 days, newest first. */
export async function listLibraryChanges(): Promise<LibraryChangeBatch[]> {
	return z.array(libraryChangeBatchSchema).parse(await invoke("list_library_changes"));
}

const removedShownSchema = z.object({
	audioFp: z.string(),
	title: z.string(),
	artist: z.string(),
	/** Where the song is or was, below the library folder. */
	path: z.string(),
	/** The device that removed it, by name. */
	by: z.string(),
	/** Whether that device is this one. */
	here: z.boolean(),
	/** What this device has of it; `streamed` is a listed song without a file. */
	onThisDevice: z.enum(["file", "streamed", "nothing"]),
	/** When it was removed, Unix seconds. */
	at: int,
});

/**
 * Why a removal waits for a person (`WhyKept` in `libsync/removals.rs`, the ones that are a
 * question).
 */
const fileRemovalSchema = z.discriminatedUnion("why", [
	/** So many songs would go at once that someone is asked first. */
	removedShownSchema.extend({ why: z.literal("tooMany"), count: int }),
	/** Someone changed the song after it was removed; `editedAt` is Unix seconds. */
	removedShownSchema.extend({
		why: z.literal("editedAfter"),
		editedBy: z.string(),
		editedAt: int,
	}),
	/** Removed before this device carried removals out on its own. */
	removedShownSchema.extend({ why: z.literal("alreadyWaiting") }),
	/** Its file went missing on a device; nobody is known to have deleted it. */
	removedShownSchema.extend({ why: z.literal("missingOnly") }),
	/** Nothing keeps the file for 30 days: no Remote Library, or it has no file of the song. */
	removedShownSchema.extend({ why: z.literal("noCopyKept") }),
	/** A device's clock is wrong, so it is not known what happened last. */
	removedShownSchema.extend({ why: z.literal("clockWrong") }),
	removedShownSchema.extend({ why: z.literal("trashRefused"), said: z.string() }),
	removedShownSchema.extend({ why: z.literal("remoteRefused"), said: z.string() }),
]);

/** A song that was removed from the shared library and waits for someone's word. */
export type FileRemoval = z.infer<typeof fileRemovalSchema>;

export type WhyRemovalWaits = FileRemoval["why"];

/** The removals that wait for someone, each with why. */
export async function listFileRemovals(): Promise<FileRemoval[]> {
	return z.array(fileRemovalSchema).parse(await invoke("list_file_removals"));
}

const removedSongSchema = removedShownSchema.extend({
	/** Songs deleted together have the same. */
	deletion: z.string(),
	/** Until when the Remote Library keeps the file, Unix seconds; `null` when it is gone. */
	keptUntil: int.nullable(),
});

/** A song removed for everyone in the last 90 days. */
export type RemovedSong = z.infer<typeof removedSongSchema>;

export async function listRemovedSongs(): Promise<RemovedSong[]> {
	return z.array(removedSongSchema).parse(await invoke("list_removed_songs"));
}

const restoredSchema = z.object({
	restored: int,
	/** Songs no file is left of, by title. */
	gone: z.array(z.string()),
});

/** What putting removed songs back did. */
export type Restored = z.infer<typeof restoredSchema>;

/** Puts removed songs back for everyone, with their tags, playlists and cues. */
export async function restoreRemovedSongs(audioFps: string[]): Promise<Restored> {
	return restoredSchema.parse(await invoke("restore_removed_songs", { audioFps }));
}

/** Keeps songs whose removal waits: every device has them again. */
export async function keepFileRemovals(audioFps: string[]): Promise<Restored> {
	return restoredSchema.parse(await invoke("keep_file_removals", { audioFps }));
}

/**
 * Lets removals through that wait: the files go to the system Trash here, and to the trash of the
 * Remote Library at the sync this asks for. Returns how many there were.
 */
export async function applyFileRemovals(audioFps: string[]): Promise<number> {
	return int.parse(await invoke("apply_file_removals", { audioFps }));
}

const undoneSchema = z.object({ reverted: int, skipped: int });

/** What taking a sync back did: fields put back, and fields left because they changed since. */
export type Undone = z.infer<typeof undoneSchema>;

/** Takes one sync's changes back, for everyone. */
export async function undoLibraryChanges(batch: number): Promise<Undone> {
	return undoneSchema.parse(await invoke("undo_library_changes", { batch }));
}

/** What happens to the shared items on this device when it leaves: keep them as local or drop them. */
export type LeaveChoice = "keepCopy" | "keepLocal";

/**
 * What becomes of the songs this device streams when it leaves their shared library or removes
 * its destination: downloaded first (leaves only when all are here), kept as songs that cannot
 * play, or removed from the library (after a copy of the database is saved).
 */
export const streamedOnLeavingSchema = z.enum(["download", "keepUnplayable", "remove"]);
export type StreamedOnLeaving = z.infer<typeof streamedOnLeavingSchema>;

const streamedSongsSchema = z.object({
	/** How many songs are listed here without a file. */
	count: int,
	/** Whether they can play: the library they come from is on a destination this device is in. */
	playable: z.boolean(),
});

/** The songs listed here without a file. */
export type StreamedSongs = z.infer<typeof streamedSongsSchema>;

export async function getStreamedSongs(): Promise<StreamedSongs> {
	return streamedSongsSchema.parse(await invoke("streamed_songs"));
}

/** Removes the songs of a shared library this device left, after a copy of the database is saved. Returns how many. */
export async function removeUnavailableStreamedSongs(): Promise<number> {
	return int.parse(await invoke("remove_unavailable_streamed_songs"));
}

/**
 * Leaves the shared library; `sync` sends and receives one last time first. `streamed` says what
 * becomes of the songs this device streams from it, and is needed when there are any.
 */
export async function libsyncLeave(
	choice: LeaveChoice,
	sync: boolean,
	streamed?: StreamedOnLeaving,
): Promise<void> {
	await invoke("libsync_leave", { choice, sync, streamed: streamed ?? null });
}

/** The name other members see this device as. */
export async function getDeviceName(): Promise<string> {
	return z.string().parse(await invoke("get_device_name"));
}

/** Names this device (blank goes back to the machine's name); returns the name now in use. */
export async function setDeviceName(name: string): Promise<string> {
	return z.string().parse(await invoke("set_device_name", { name }));
}

/** Removes a destination; `streamed` says what becomes of the songs streamed from its shared library. */
export async function removeSyncTarget(id: number, streamed?: StreamedOnLeaving): Promise<void> {
	await invoke("remove_sync_target", { id, streamed: streamed ?? null });
}

// ---- backups ----------------------------------------------------------------

/** How a Backup stands, and why when it is stopped (`backup::BackupStatus`). */
export const backupStatusSchema = z.discriminatedUnion("kind", [
	z.object({ kind: z.literal("notYet") }),
	z.object({ kind: z.literal("running") }),
	z.object({ kind: z.literal("upToDate") }),
	z.object({ kind: z.literal("incomplete"), failed: int }),
	z.object({ kind: z.literal("unreachable"), error: z.string() }),
	/** The destination's key is not in this computer's keychain, as after a restore. */
	z.object({ kind: z.literal("needsCredentials") }),
	z.object({ kind: z.literal("failed"), error: z.string() }),
	/**
	 * What waits for the user: `removals` when more than 25 songs left at once, and `differing`
	 * files this Backup did not put there that sit at a song's path and differ from it.
	 */
	z.object({ kind: z.literal("held"), removals: int, differing: int }),
	z.object({ kind: z.literal("claimedByAnotherDevice"), deviceName: z.string() }),
	z.object({ kind: z.literal("holdsSharedLibrary") }),
]);

export type BackupStatus = z.infer<typeof backupStatusSchema>;

/** What a Backup's last run did (`backup::LastRun`). */
const backupRunSchema = z.object({
	startedAt: int,
	finishedAt: int,
	outcome: backupStatusSchema,
	uploaded: int,
	moved: int,
	replaced: int,
	removed: int,
	failed: int,
	/** The first failures, in words. */
	errors: z.array(z.string()),
	/** Files this device did not put there and that are no song's: left alone. */
	foreign: int,
	/** How many of those are audio files. */
	foreignSongs: int,
	/** Files of songs that went missing less than 7 days ago, or are streamed now: kept. */
	held: int,
});

export type BackupRun = z.infer<typeof backupRunSchema>;

export const backupViewSchema = z.object({
	targetId: int,
	status: backupStatusSchema,
	lastRun: backupRunSchema.nullable(),
	songsHeld: int,
	bytesHeld: int,
	/** Songs this device streams: it has no file of them to copy. */
	streamedNotIncluded: int,
	/** When the copy of the database was last made or found unchanged. */
	databaseCheckedAt: int.nullable(),
	/** It is of the device this library was restored from: this one may back up here instead. */
	canTakeOver: z.boolean(),
});

export type BackupView = z.infer<typeof backupViewSchema>;

/** How every Backup stands. */
export async function backupViews(): Promise<BackupView[]> {
	return z.array(backupViewSchema).parse(await invoke("backup_views"));
}

/** Backs up one destination as soon as nothing else uses the destinations. */
export async function backupNow(targetId: number): Promise<void> {
	await invoke("backup_now", { targetId });
}

/** Lets the removals the last run held go through, and backs up again. */
export async function backupAllowRemovals(targetId: number): Promise<number> {
	return int.parse(await invoke("backup_allow_removals", { targetId }));
}

/** Lets the Backup replace the files that differ from your songs, and backs up again. */
export async function backupAllowReplacing(targetId: number): Promise<number> {
	return int.parse(await invoke("backup_allow_replacing", { targetId }));
}

/** Makes a destination without a role a Backup of this device, and starts its first run. */
export async function chooseBackup(targetId: number): Promise<void> {
	await invoke("choose_backup", { targetId });
}

export const backupProgressSchema = z.object({
	targetId: int,
	done: int,
	total: int,
	failed: int,
	current: z.string(),
});

export type BackupProgress = z.infer<typeof backupProgressSchema>;

/** Subscribes to the progress of Backup runs that copy something. */
export function onBackupProgress(handler: (p: BackupProgress) => void): Promise<() => void> {
	return listen("backup-progress", (e) => {
		const parsed = backupProgressSchema.safeParse(e.payload);
		if (parsed.success) {
			handler(parsed.data);
		}
	});
}

export const backupStatusChangeSchema = z.discriminatedUnion("phase", [
	z.object({ phase: z.literal("started"), targetId: int }),
	z.object({
		phase: z.literal("ended"),
		targetId: int,
		/** The run put, moved or set aside a song. */
		wrote: z.boolean(),
		/** It got through everything, rather than giving way to a sync or being stopped. */
		completed: z.boolean(),
	}),
]);

export type BackupStatusChange = z.infer<typeof backupStatusChangeSchema>;

/** Fires when a Backup's run starts and when it ends. */
export function onBackupStatus(handler: (change: BackupStatusChange) => void): Promise<() => void> {
	return listen("backup-status", (e) => {
		const parsed = backupStatusChangeSchema.safeParse(e.payload);
		if (parsed.success) {
			handler(parsed.data);
		}
	});
}

// ---- restoring from a backup -------------------------------------------------

const relPathSchema = z.array(z.string()).min(1);

/** A database copy by its file name on the Backup. */
const copyNameSchema = z.string().min(1).brand<"CopyName">();
export type CopyName = z.infer<typeof copyNameSchema>;

/** A folder of songs the Backup set aside, named by when it did. */
const asideFolderSchema = z.string().min(1).brand<"AsideFolder">();
export type AsideFolder = z.infer<typeof asideFolderSchema>;

/** A song the Backup replaced or removed, kept for 30 days (`backup::restore::Aside`). */
const asideSchema = z.object({
	folder: asideFolderSchema,
	path: relPathSchema,
	size: int,
	at: int,
});
export type Aside = z.infer<typeof asideSchema>;

const databaseCopySchema = z.object({ name: copyNameSchema, at: int, size: int });
export type DatabaseCopy = z.infer<typeof databaseCopySchema>;

/** Whose Backup a folder holds (`backup::restore::BackupOwner`). */
const backupOwnerSchema = z.discriminatedUnion("kind", [
	z.object({ kind: z.literal("thisDevice") }),
	z.object({ kind: z.literal("anotherDevice"), deviceName: z.string() }),
	z.object({ kind: z.literal("unknown") }),
]);
export type BackupOwner = z.infer<typeof backupOwnerSchema>;

/** What can be restored from a destination; both lists newest first. */
export const restoreContentsSchema = z.object({
	owner: backupOwnerSchema,
	copies: z.array(databaseCopySchema),
	aside: z.array(asideSchema),
});
export type RestoreContents = z.infer<typeof restoreContentsSchema>;

/** What a whole restore did to the library folder (`backup::restore::Counts`). */
const restoreCountsSchema = z.object({
	downloaded: int,
	alreadyHere: int,
	/** Of `downloaded`, how many took the place of another file, now in the Trash. */
	replaced: int,
	failed: int,
	/** The first failures, in words. */
	errors: z.array(z.string()),
	/** Songs of the copy that the Backup has no file for. */
	missing: int,
});
export type RestoreCounts = z.infer<typeof restoreCountsSchema>;

/** Where a whole restore stopped (`backup::restore::Step`). */
const restoreStepSchema = z.enum(["savingLibrary", "databaseCopy", "listing", "songs", "swap"]);
export type RestoreStep = z.infer<typeof restoreStepSchema>;

/** How far a whole restore is (`backup::restore::RestoreState`). */
export const restoreStateSchema = z.discriminatedUnion("kind", [
	z.object({ kind: z.literal("none") }),
	z.object({ kind: z.literal("listing") }),
	z.object({
		kind: z.literal("downloading"),
		done: int,
		total: int,
		failed: int,
		/** Of `done`, how many were there from before the app was last quit. */
		resumed: int,
		current: z.string(),
	}),
	z.object({ kind: z.literal("waitingForRestart"), counts: restoreCountsSchema }),
	z.object({
		kind: z.literal("failed"),
		at: restoreStepSchema,
		error: z.string(),
		/** It goes on by itself once the destination answers. */
		triesAgain: z.boolean(),
	}),
]);
export type RestoreState = z.infer<typeof restoreStateSchema>;

/** A whole library to restore. */
const libraryRestoreSchema = z.object({
	targetId: int,
	copy: copyNameSchema,
	/** The library folder the songs go to. */
	root: z.string().min(1),
});
export type LibraryRestore = z.infer<typeof libraryRestoreSchema>;

/** What `start_restore` takes (`backup::restore::Restore`). */
export const restoreSchema = z.discriminatedUnion("kind", [
	z.object({
		kind: z.literal("song"),
		targetId: int,
		folder: asideFolderSchema,
		path: relPathSchema,
	}),
	libraryRestoreSchema.extend({ kind: z.literal("library") }),
]);
export type Restore = z.infer<typeof restoreSchema>;

export const startedRestoreSchema = z.discriminatedUnion("kind", [
	/** `replaced`: the file that was there is in the Trash. */
	z.object({ kind: z.literal("songBack"), replaced: z.boolean() }),
	z.object({ kind: z.literal("songAlreadyThere") }),
	z.object({ kind: z.literal("library") }),
]);
export type StartedRestore = z.infer<typeof startedRestoreSchema>;

/** Everything there is to show of restoring (`backup::restore::RestoreView`). */
export const restoreViewSchema = z.object({
	state: restoreStateSchema,
	/** What is being restored, while a restore goes on. */
	restore: libraryRestoreSchema.nullable(),
	/** The restore this library came from, until the user has read it. */
	restored: z
		.object({ targetId: int, copyAt: int, restoredAt: int, counts: restoreCountsSchema })
		.nullable(),
	/** The shared library the restored one was in, until this device is in one again. */
	rejoin: z.object({ name: z.string().nullable(), targetId: int.nullable() }).nullable(),
});
export type RestoreView = z.infer<typeof restoreViewSchema>;

export async function restoreView(): Promise<RestoreView> {
	return restoreViewSchema.parse(await invoke("restore_view"));
}

/** Reads from the destination what it has to restore. */
export async function restoreContents(targetId: number): Promise<RestoreContents> {
	return restoreContentsSchema.parse(await invoke("restore_contents", { targetId }));
}

/** Puts one song back at once, or starts restoring a whole library. */
export async function startRestore(what: Restore): Promise<StartedRestore> {
	return startedRestoreSchema.parse(
		await invoke("start_restore", { what: restoreSchema.parse(what) }),
	);
}

/** Goes on with a restore that stopped, or looks again for the songs that did not come. */
export async function retryRestore(): Promise<void> {
	await invoke("retry_restore");
}

/** Gives a whole restore up: the library stays as it is. */
export async function stopRestore(): Promise<void> {
	await invoke("stop_restore");
}

/** The user has read how the restore went. */
export async function dismissRestored(): Promise<void> {
	await invoke("dismiss_restored");
}

/** Backs up to this destination in place of the device the library was restored from. */
export async function takeOverBackup(targetId: number): Promise<void> {
	await invoke("take_over_backup", { targetId });
}

/** Asks for the folder a restored library's songs go to; null when cancelled. */
export function pickRestoreFolder(): Promise<string | null> {
	return pickPath({
		kind: "folder",
		purpose: "library",
		title: "Choose where your songs go",
		confirmLabel: "Use this folder",
	});
}

/** Fires at every step of a whole restore. */
export function onRestoreStatus(handler: (state: RestoreState) => void): Promise<() => void> {
	return listen("restore-status", (e) => {
		const parsed = restoreStateSchema.safeParse(e.payload);
		if (parsed.success) {
			handler(parsed.data);
		}
	});
}

// ---- Jellyfin ---------------------------------------------------------------

const jellyfinUserIdSchema = z.string().min(1).brand<"JellyfinUserId">();
export type JellyfinUserId = z.infer<typeof jellyfinUserIdSchema>;
const jellyfinLibraryIdSchema = z.string().min(1).brand<"JellyfinLibraryId">();
export type JellyfinLibraryId = z.infer<typeof jellyfinLibraryIdSchema>;

const jellyfinUserSchema = z.object({ id: jellyfinUserIdSchema, name: z.string() });
export type JellyfinUser = z.infer<typeof jellyfinUserSchema>;

const jellyfinLibrarySchema = z.object({
	id: jellyfinLibraryIdSchema,
	name: z.string(),
	/** Folders the library scans, as paths on the server. */
	locations: z.array(z.string()),
});
export type JellyfinLibrary = z.infer<typeof jellyfinLibrarySchema>;

/** What a Jellyfin server offers: its users and the libraries that can hold songs. */
const jellyfinServerSchema = z.object({
	name: z.string(),
	version: z.string(),
	users: z.array(jellyfinUserSchema),
	libraries: z.array(jellyfinLibrarySchema),
});
export type JellyfinServer = z.infer<typeof jellyfinServerSchema>;

/** Who sees the playlists dubpl8 makes, besides the user they belong to. */
const jellyfinVisibilitySchema = z.discriminatedUnion("kind", [
	z.object({ kind: z.literal("onlyMe") }),
	z.object({ kind: z.literal("everyone") }),
	/** These users can play them, not edit them. */
	z.object({ kind: z.literal("users"), users: z.array(jellyfinUserIdSchema) }),
]);
export type JellyfinVisibility = z.infer<typeof jellyfinVisibilitySchema>;

/** The Jellyfin server that scans a destination. Its API key stays in the keychain. */
const jellyfinSettingsSchema = z.object({
	url: z.string().min(1),
	serverName: z.string(),
	user: jellyfinUserSchema,
	library: z.object({ id: jellyfinLibraryIdSchema, name: z.string() }),
	visibility: jellyfinVisibilitySchema,
});
export type JellyfinSettings = z.infer<typeof jellyfinSettingsSchema>;

export async function jellyfinSettings(targetId: number): Promise<JellyfinSettings | null> {
	return jellyfinSettingsSchema.nullable().parse(await invoke("jellyfin_settings", { targetId }));
}

/** Reads a server's users and libraries. No `apiKey` uses the one saved for the destination. */
export async function probeJellyfin(p: {
	targetId: number;
	url: string;
	apiKey?: string | undefined;
}): Promise<JellyfinServer> {
	return jellyfinServerSchema.parse(
		await invoke("jellyfin_probe", { targetId: p.targetId, url: p.url, apiKey: p.apiKey ?? null }),
	);
}

/** Saves the server once it confirms the key, user and library. No `apiKey` keeps the saved one. */
export async function saveJellyfin(p: {
	targetId: number;
	url: string;
	apiKey?: string | undefined;
	userId: JellyfinUserId;
	libraryId: JellyfinLibraryId;
	visibility: JellyfinVisibility;
}): Promise<JellyfinSettings> {
	return jellyfinSettingsSchema.parse(
		await invoke("jellyfin_save", {
			targetId: p.targetId,
			url: p.url,
			apiKey: p.apiKey ?? null,
			userId: p.userId,
			libraryId: p.libraryId,
			visibility: p.visibility,
		}),
	);
}

/** How many of a destination's synced songs its Jellyfin library has. */
const jellyfinSongCheckSchema = z.object({
	synced: int.nonnegative(),
	found: int.nonnegative(),
	/** Not in Jellyfin: not scanned yet, or outside the chosen library. */
	missing: int.nonnegative(),
	/** Several Jellyfin songs fit equally well, so none is used. */
	ambiguous: int.nonnegative(),
	/** Destination paths of a few songs not found. */
	examples: z.array(z.string()),
});
export type JellyfinSongCheck = z.infer<typeof jellyfinSongCheckSchema>;

export async function checkJellyfinSongs(targetId: number): Promise<JellyfinSongCheck> {
	return jellyfinSongCheckSchema.parse(await invoke("jellyfin_check_songs", { targetId }));
}

/** Forgets the destination's Jellyfin server and key. Playlists already there stay. */
export async function forgetJellyfin(targetId: number): Promise<void> {
	await invoke("jellyfin_forget", { targetId });
}

const runSchema = z.object({
	id: int,
	targetId: int,
	tailnet: z.string(),
	machine: z.string(),
	path: z.array(z.string()),
	startedAt: int,
	finishedAt: int,
	uploaded: int,
	skipped: int,
	failed: int,
	deleted: int,
	firstError: z.string().nullable(),
	errors: z.array(z.string()),
	batch: int,
});

export type SyncRun = z.infer<typeof runSchema>;

export async function syncHistory(limit: number): Promise<SyncRun[]> {
	return z.array(runSchema).parse(await invoke("sync_history", { limit }));
}

export const runFileSchema = z.object({
	/** Its place in the order the run got to the files. */
	n: int.nonnegative(),
	/** What the run did to it: `upload`, `replace`, `move`, `delete`, `update`, `merge`,
	 * `conflict` or `sidecar`. */
	kind: z.enum(["upload", "replace", "move", "delete", "update", "merge", "conflict", "sidecar"]),
	/** Its place below the destination folder. */
	path: z.string(),
	/** Move only: where it was. */
	from: z.string().nullable(),
	size: int.nonnegative().nullable(),
	/** Why it was not done; `null` when it was. */
	error: z.string().nullable(),
});

/** One file a sync run touched or tried to. */
export type RunFile = z.infer<typeof runFileSchema>;

/** The files a sync run touched, in the order it got to them; empty once they were forgotten. */
export async function syncRunFiles(runId: number): Promise<RunFile[]> {
	return z.array(runFileSchema).parse(await invoke("sync_run_files", { runId }));
}

const historyDeviceSchema = z.object({
	id: z.string(),
	name: z.string(),
	/** This device. */
	here: z.boolean(),
});

export type HistoryDevice = z.infer<typeof historyDeviceSchema>;

/** A change to a library setting in words, as the backend's registry of settings says it. */
const librarySettingWordsSchema = z.object({
	/** What changed, e.g. "Key notation". */
	label: z.string(),
	from: z.string().nullable(),
	to: z.string().nullable(),
	tone: z.enum(["add", "remove", "change"]),
});

export const editHistoryEntrySchema = z.object({
	n: int,
	/** Unix seconds. */
	at: int,
	device: historyDeviceSchema,
	/** What kind of thing changed: `tag`, `playlist`, `track_tag`, `song_tags`, `analysis`, …. */
	kind: z.string(),
	/** Its ID in the shared library's log. */
	item: z.string(),
	/** The tag, playlist, smart playlist or folder it is, or a song was put in, by its name now. */
	itemName: z.string().nullable(),
	song: z
		.object({
			audioFp: z.string(),
			trackId: int.nullable(),
			title: z.string().nullable(),
			artist: z.string().nullable(),
		})
		.nullable(),
	field: z.string(),
	value: z.unknown(),
	/** What the field held before; `null` when it held nothing. */
	previous: z.unknown().nullable(),
	/** The sync that brought it in; `null` for this device's own edits. */
	batch: int.nullable(),
	/** A change to a library setting, in words. */
	setting: librarySettingWordsSchema.nullable(),
});

/** One field of one thing, changed, with who changed it and when. */
export type EditHistoryEntry = z.infer<typeof editHistoryEntrySchema>;

/** Which edits to list; every filter left out lists everything. */
export interface EditHistoryQuery {
	trackId?: number;
	device?: string;
	batch?: number;
	kinds?: string[];
	/** Only edits older than this entry's `n`, for the next page. */
	before?: number;
	limit: number;
}

/** Edits to the shared library's data, this device's and other devices', newest first. */
export async function editHistory(query: EditHistoryQuery): Promise<EditHistoryEntry[]> {
	return z.array(editHistoryEntrySchema).parse(await invoke("edit_history", { query }));
}

export const historyDeviceEditsSchema = z.object({
	device: historyDeviceSchema,
	edits: int.nonnegative(),
	lastAt: int,
});

export type HistoryDeviceEdits = z.infer<typeof historyDeviceEditsSchema>;

/** The devices with edits in the edit history, most edits first. */
export async function editHistoryDevices(): Promise<HistoryDeviceEdits[]> {
	return z.array(historyDeviceEditsSchema).parse(await invoke("edit_history_devices"));
}

export async function dismissSyncRuns(ids: number[]): Promise<void> {
	await invoke("dismiss_sync_runs", { ids });
}

/** Whose runs: an import folder's (`import:<id>`), or the rekordbox file's. */
export type ActivitySource = `import:${number}` | "rekordbox";

const activitySchema = z.object({
	id: int,
	source: z.string(),
	startedAt: int,
	finishedAt: int,
	ok: int,
	skipped: int,
	failed: int,
	items: z.array(z.string()),
	errors: z.array(z.string()),
});

export type Activity = z.infer<typeof activitySchema>;

/** Past runs of an import or export source, newest first. */
export async function activityHistory(source: ActivitySource, limit: number): Promise<Activity[]> {
	return z.array(activitySchema).parse(await invoke("activity_history", { source, limit }));
}

export async function dismissActivity(ids: number[]): Promise<void> {
	await invoke("dismiss_activity", { ids });
}

const sideSchema = z.enum(["mine", "theirs"]);
export type Side = z.infer<typeof sideSchema>;

/** One tag field a merge row shows: the common ancestor and both edits. */
const fieldMergeSchema = z.object({
	field: z.string(),
	base: z.string().nullable(),
	mine: z.string().nullable(),
	theirs: z.string().nullable(),
	/** Which side wins when only one changed the field; `null` when both did and someone must choose. */
	side: sideSchema.nullable(),
});
export type FieldMerge = z.infer<typeof fieldMergeSchema>;

/** What the user chose for a merge (per clashing field) or a conflict (which copy stays). */
export interface Resolution {
	keep?: Side;
	fields: Record<string, Side>;
}

/** Why a change on the Remote Library waits for a person (`NeedsYou` in `auto_files.rs`). */
const needsYouReasonSchema = z.enum([
	"changedOnBoth",
	"sameTagChanged",
	"noEarlierSync",
	"otherPlace",
	"duplicate",
	"removedFromLibrary",
	"bringIn",
	"systemFile",
	"emptied",
]);
export type NeedsYouReason = z.infer<typeof needsYouReasonSchema>;

/** What becomes of a planned change on the Remote Library when nobody presses Sync. */
const handlingSchema = z.discriminatedUnion("how", [
	z.object({ how: z.literal("automatic") }),
	z.object({ how: z.literal("needsYou"), why: needsYouReasonSchema }),
	/** Nothing to decide: it is on its way here, or ignored. */
	z.object({ how: z.literal("leftAlone") }),
]);
export type Handling = z.infer<typeof handlingSchema>;

const actionSchema = z.object({
	id: int,
	targetId: int,
	kind: z.enum(["upload", "replace", "move", "delete", "update", "merge", "conflict", "sidecar"]),
	rel: z.array(z.string()),
	from: z.array(z.string()).nullable(),
	size: int,
	remoteSize: int.nullable(),
	note: z.string().nullable(),
	optional: z.boolean(),
	tags: z
		.array(z.object({ field: z.string(), from: z.string().nullable(), to: z.string().nullable() }))
		.nullable(),
	localSize: int.nullable(),
	merge: z.array(fieldMergeSchema).nullable(),
	/** The library song this file is; a delete's may have left the library since. */
	trackId: int.nullable(),
	/** Delete only: the library song with the same audio, when the file duplicates one. */
	duplicateOf: int.nullable(),
	/** Sidecar only: a macOS `._` file on the destination, or in the library (`rel` below it). */
	place: z.enum(["destination", "library"]).nullable(),
	/** `null` on every destination but the Remote Library. */
	handling: handlingSchema.nullable(),
});
export type SyncAction = z.infer<typeof actionSchema>;

const targetPlanSchema = z.object({
	targetId: int,
	name: z.string(),
	error: z.string().nullable(),
	actions: z.array(actionSchema),
	held: z.array(z.object({ rel: z.array(z.string()), reason: z.string() })),
	inSync: int,
	remoteTotal: int,
	unchecked: int,
	/** Folders on the destination holding files, with how many are directly in each. */
	folders: z.array(z.object({ rel: z.array(z.string()), files: int })),
});
export type TargetPlan = z.infer<typeof targetPlanSchema>;

/** Names one background read of one destination; a review applies the plans it showed by these. */
const planIdSchema = z.string().brand<"PlanId">();
export type PlanId = z.infer<typeof planIdSchema>;

const applySummarySchema = z.object({
	targetId: int,
	name: z.string(),
	uploaded: int,
	moved: int,
	deleted: int,
	updated: int,
	merged: int,
	/** macOS `._` files removed, on the destination and in the library. */
	sidecarsRemoved: int,
	failed: z.array(z.string()),
	failedTotal: int,
	backupDir: z.string().nullable(),
});
export type ApplySummary = z.infer<typeof applySummarySchema>;

/**
 * Runs the confirmed actions of a plan. Overwritten and deleted files are backed up first, and a
 * library file replaced by the destination's copy goes to the Trash. `resolutions` settles merges
 * and conflicts by action id.
 */
export async function syncApply(
	planIds: PlanId[],
	actionIds: number[],
	resolutions: Record<number, Resolution> = {},
): Promise<ApplySummary[]> {
	return z
		.array(applySummarySchema)
		.parse(await invoke("sync_apply", { planIds, actionIds, resolutions }));
}

const remoteFileSchema = z.object({ rel: z.array(z.string()), size: int });
export type RemoteFile = z.infer<typeof remoteFileSchema> & { otherFormat?: string | null };

const missingFileSchema = remoteFileSchema.extend({
	otherFormat: z.string().nullable(),
	/** `null` on every destination but the Remote Library. */
	handling: handlingSchema.nullable(),
});

/** The pull side of a read: audio files on the destination that the library does not have. */
const pullScanSchema = z.object({
	total: int,
	missing: z.array(missingFileSchema),
	error: z.string().nullable(),
});

/** A path on a destination, one name per segment, relative to the destination folder. */
const remotePathSchema = z.array(z.string().min(1)).min(1);
export type RemotePath = z.infer<typeof remotePathSchema>;

/** What an ignore rule covers: one file, or everything under a folder (an album). */
const ignoreScopeSchema = z.enum(["file", "folder"]);
export type IgnoreScope = z.infer<typeof ignoreScopeSchema>;

/** Destination-only files the review leaves out: never copied here, never deleted there. */
export const ignoreRuleSchema = z.object({ rel: remotePathSchema, scope: ignoreScopeSchema });
export type IgnoreRule = z.infer<typeof ignoreRuleSchema>;

/** An ignore rule with how many files of the shown read it hides. */
const ignoredSchema = ignoreRuleSchema.extend({ files: int });
export type Ignored = z.infer<typeof ignoredSchema>;

/**
 * One background read of one destination: what a push would do and what a pull would bring,
 * without the files the user ignored there, and the ignore rules themselves.
 */
const targetScanSchema = z.object({
	targetId: int,
	planId: planIdSchema,
	scannedAt: int,
	plan: targetPlanSchema,
	pull: pullScanSchema,
	ignored: z.array(ignoredSchema),
});
export type TargetScan = z.infer<typeof targetScanSchema>;

const scanSummarySchema = z.object({
	targetId: int,
	planId: planIdSchema,
	scannedAt: int,
	error: z.string().nullable(),
	toPull: int,
	toPush: int,
	/** How many files wait for a person; `null` on every destination but the Remote Library. */
	needsYou: int.nullable(),
});
export type ScanSummary = z.infer<typeof scanSummarySchema>;

const scanStatusSchema = z.object({
	scans: z.array(scanSummarySchema),
	queued: z.array(int),
	scanning: int.nullable(),
});
export type ScanStatus = z.infer<typeof scanStatusSchema>;

/** What the background reads found for each destination, and which are waiting or being read. */
export async function syncScans(): Promise<ScanStatus> {
	return scanStatusSchema.parse(await invoke("sync_scans"));
}

/** The latest read of one destination, or null before its first read. */
export async function syncScan(targetId: number): Promise<TargetScan | null> {
	return targetScanSchema.nullable().parse(await invoke("sync_scan", { targetId }));
}

/** Leaves destination-only files or folders out of a destination's review from now on. */
export async function syncIgnore(targetId: number, rules: IgnoreRule[]): Promise<void> {
	await invoke("sync_ignore", { targetId, rules: z.array(ignoreRuleSchema).parse(rules) });
}

/** Shows ignored files or folders in a destination's review again. */
export async function syncUnignore(targetId: number, rules: IgnoreRule[]): Promise<void> {
	await invoke("sync_unignore", { targetId, rules: z.array(ignoreRuleSchema).parse(rules) });
}

/** Reads the given destinations again, ahead of anything else waiting. */
export async function syncRescan(targetIds: number[]): Promise<void> {
	await invoke("sync_rescan", { targetIds });
}

/** Fires whenever a background read starts, finishes or is queued. */
export function onSyncScan(handler: () => void): Promise<() => void> {
	return listen("sync-scan", () => handler());
}

const verifiedSchema = z.object({
	rel: z.array(z.string()),
	duplicateOf: z.string().nullable(),
	checked: z.boolean(),
});
export type Verified = z.infer<typeof verifiedSchema>;

/** Compares the audio of destination files with the library by content fingerprint. */
export async function remoteVerify(targetId: number, files: string[][]): Promise<Verified[]> {
	return z.array(verifiedSchema).parse(await invoke("remote_verify", { targetId, files }));
}

const pullOutcomeSchema = z.object({
	pulled: int,
	skipped: int,
	failed: z.array(z.string()),
	failedTotal: int,
});
export type PullOutcome = z.infer<typeof pullOutcomeSchema>;

/** Downloads the given files (paths relative to the destination) into the library. */
export async function remotePull(targetId: number, files: string[][]): Promise<PullOutcome> {
	return pullOutcomeSchema.parse(await invoke("remote_pull", { targetId, files }));
}

/** A file or folder on a destination, by path below the destination folder. */
export interface RemoteItem {
	rel: string[];
	isDir: boolean;
}

/** Copies files and folders of a destination into a library folder. Existing files are skipped. */
export async function remoteDownload(
	targetId: number,
	items: RemoteItem[],
	dest: string,
): Promise<PullOutcome> {
	return pullOutcomeSchema.parse(await invoke("remote_download", { targetId, items, dest }));
}

/** Copies library files and folders to a destination folder. Existing files are skipped. */
export async function remoteUpload(
	targetId: number,
	paths: string[],
	dest: string[],
): Promise<PullOutcome> {
	return pullOutcomeSchema.parse(await invoke("remote_upload", { targetId, paths, dest }));
}

/** Moves files and folders into another folder of the same destination; returns how many moved. */
export async function remoteMove(
	targetId: number,
	items: RemoteItem[],
	dest: string[],
): Promise<number> {
	return int.parse(await invoke("remote_move", { targetId, items, dest }));
}

const pullProgressSchema = z.object({ done: int, total: int, current: z.string() });
export type PullProgress = z.infer<typeof pullProgressSchema>;

export function onPullProgress(handler: (p: PullProgress) => void): Promise<() => void> {
	return listen("pull-progress", (e) => {
		const parsed = pullProgressSchema.safeParse(e.payload);
		if (parsed.success) {
			handler(parsed.data);
		}
	});
}

export type ServiceId = "appleCovers" | "tailscale" | "r2" | "rekordbox" | "usb" | "lookup";

/** Explicit on/off choices by service id; a service never switched is absent. */
export async function serviceFlags(): Promise<Record<string, string>> {
	return Object.fromEntries(
		z.array(z.tuple([z.string(), z.string()])).parse(await invoke("service_flags")),
	);
}

export async function setServiceEnabled(id: ServiceId, enabled: boolean): Promise<void> {
	await invoke("set_service_enabled", { id, enabled });
}

export const syncProgressSchema = z.object({
	targetId: int,
	done: int,
	total: int,
	/** Files that went wrong so far in this run. */
	failed: int,
	current: z.string(),
	/** The Remote Library's songs syncing on their own, not a sync someone started. */
	automatic: z.boolean(),
});

export type SyncProgress = z.infer<typeof syncProgressSchema>;

/** Subscribes to sync progress; returns an unsubscribe function. */
export function onSyncProgress(handler: (p: SyncProgress) => void): Promise<() => void> {
	return listen("sync-progress", (e) => {
		const parsed = syncProgressSchema.safeParse(e.payload);
		if (parsed.success) {
			handler(parsed.data);
		}
	});
}

// ---- rekordbox ------------------------------------------------------------

const rekordboxSchema = z.object({
	path: z.string().nullable(),
	exportedAt: int.nullable(),
	playlists: int,
	tracks: int,
	error: z.string().nullable(),
});

export type RekordboxStatus = z.infer<typeof rekordboxSchema>;

export async function rekordboxStatus(): Promise<RekordboxStatus> {
	return rekordboxSchema.parse(await invoke("rekordbox_status"));
}

/** Asks where to save the rekordbox XML. Returns null if cancelled. */
export function pickRekordboxFile(): Promise<string | null> {
	return pickPath({
		kind: "save",
		purpose: "rekordbox",
		title: "Save the rekordbox library",
		confirmLabel: "Save here",
		defaultName: "dubpl8-rekordbox.xml",
		extension: "xml",
	});
}

/** Sets (or clears, with null) the export file; it is written immediately. */
export async function setRekordboxPath(path: string | null): Promise<RekordboxStatus> {
	return rekordboxSchema.parse(await invoke("rekordbox_set_path", { path }));
}

export async function exportRekordbox(tagOrder: TagOrder): Promise<RekordboxStatus> {
	return rekordboxSchema.parse(await invoke("rekordbox_export", { tagOrder }));
}

const rekordboxLibrarySchema = z
	.object({
		tracks: int,
		playlists: z.array(
			z.object({
				folders: z.array(z.string()),
				name: z.string(),
				tracks: z.array(z.object({ title: z.string(), artist: z.string() })),
			}),
		),
	})
	.nullable();

export type RekordboxLibrary = NonNullable<z.infer<typeof rekordboxLibrarySchema>>;

/** What the exported rekordbox file holds right now; null before it has been written. */
export async function rekordboxLibrary(): Promise<RekordboxLibrary | null> {
	return rekordboxLibrarySchema.parse(await invoke("rekordbox_library"));
}

/** rekordbox's two libraries, each for the players that read it. */
const rekordboxFormatsSchema = z.object({
	/** `export.pdb`: the CDJ-3000 and older players. */
	deviceLibrary: z.boolean(),
	/** `exportLibrary.db`: the CDJ-3000X, Opus Quad, XDJ-AZ and Omnis Duo. */
	oneLibrary: z.boolean(),
});

export type RekordboxFormats = z.infer<typeof rekordboxFormatsSchema>;

/** Both of rekordbox's libraries: what a new selection starts with. */
export const BOTH_REKORDBOX_FORMATS: RekordboxFormats = { deviceLibrary: true, oneLibrary: true };

/** The formats a USB export writes onto the drive, each for the players that read it. */
const usbOutputsSchema = z.object({
	/** rekordbox's libraries, for Pioneer and AlphaTheta players. */
	rekordbox: z.boolean(),
	/** The playlists as Serato crates. */
	serato: z.boolean(),
	/** The songs, their cues and the playlists as VirtualDJ reads them. */
	virtualDj: z.boolean(),
	/** The library Gemini MDJ players read. */
	gemini: z.boolean(),
	/** Each playlist as a folder of its songs, for players that only browse folders. */
	playlistFolders: z.boolean(),
	/** Which of rekordbox's two libraries `rekordbox` writes; at least one. */
	rekordboxFormats: rekordboxFormatsSchema,
});

export type UsbOutputs = z.infer<typeof usbOutputsSchema>;

/** The song tags a playlist folder's file names can be made of. */
export const FOLDER_NAME_TAGS = [
	"fileName",
	"title",
	"artist",
	"album",
	"genre",
	"key",
	"bpm",
	"year",
	"trackNumber",
] as const;

export type FolderNameTag = (typeof FOLDER_NAME_TAGS)[number];

/** The most parts a file name template holds, as `playlist_folders::file_name` allows. */
export const FOLDER_NAME_MAX_PARTS = 16;
/** The longest piece of text between tags, in characters. */
export const FOLDER_NAME_MAX_TEXT = 40;

const folderNamePartSchema = z.union([
	z.object({ tag: z.enum(FOLDER_NAME_TAGS) }).strict(),
	z
		.object({
			text: z
				.string()
				.min(1)
				.refine((t) => [...t].length <= FOLDER_NAME_MAX_TEXT, "Text is too long"),
		})
		.strict(),
]);

export type FolderNamePart = z.infer<typeof folderNamePartSchema>;

/** How songs in playlist folders are named after their position: tags and text, at least one tag. */
export const folderFileNamesSchema = z
	.array(folderNamePartSchema)
	.max(FOLDER_NAME_MAX_PARTS)
	.refine((parts) => parts.some((p) => "tag" in p), "A file name needs at least one tag");

export type FolderFileNames = z.infer<typeof folderFileNamesSchema>;

/** The song's own file name: what a new selection starts with. */
export const DEFAULT_FOLDER_FILE_NAMES: FolderFileNames = [{ tag: "fileName" }];

/**
 * Every tag by its path, in the order this device's sidebar lists them (`smart_tree::TagOrder`): what
 * the backend lists by tag comes in it, on the screen and in an export. Tags it leaves out come after
 * the others, by name.
 */
export const tagOrderSchema = z.array(z.string()).readonly().brand<"TagOrder">();

export type TagOrder = z.infer<typeof tagOrderSchema>;

/** No order of the device's own: every tag by name. */
export const TAGS_BY_NAME: TagOrder = tagOrderSchema.parse([]);

/**
 * Names a playlist a "Group by" folder works out (`smart_tree::ComputedKey`): the folder, then each
 * tag picked, by their uids. A `~` after a tag leaves out the tags below it. It goes into an
 * address as it is.
 */
export const computedKeySchema = z
	.string()
	.regex(/^[A-Za-z0-9-]+(\.[A-Za-z0-9-]+~?)+$/, "Not a playlist of a “Group by” folder")
	.brand<"ComputedKey">();

export type ComputedKey = z.infer<typeof computedKeySchema>;

const exportSelectionSchema = z.object({
	/** Library playlists, by id. */
	playlists: z.array(int),
	/** Tags exported as playlists (a tag includes the songs of the tags below it). */
	tags: z.array(z.string()),
	/** Entries of `tags` exported without the songs of the tags below them. */
	tagOnly: z.array(z.string()),
	/** Smart playlists, by id. */
	smart: z.array(int),
	/** Playlists the "Group by" folders work out. */
	computed: z.array(computedKeySchema),
	/** USB drives: what happens to the playlists and songs already there. */
	usbMode: z.enum(["add", "replacePlaylists", "replaceAll"]),
	/** USB drives: the formats written onto the drive. */
	usbOutputs: usbOutputsSchema,
	/** USB drives: how songs in playlist folders are named. */
	usbFolderFileNames: folderFileNamesSchema,
});

export type UsbMode = ExportSelection["usbMode"];

/** What a destination gets; saved each time it is exported to, so it is what it holds. */
export type ExportSelection = z.infer<typeof exportSelectionSchema>;

export async function rekordboxSelection(): Promise<ExportSelection> {
	return exportSelectionSchema.parse(await invoke("rekordbox_selection"));
}

/** Saves what goes into the rekordbox file and writes it. */
export async function setRekordboxSelection(
	selection: ExportSelection,
	tagOrder: TagOrder,
): Promise<ExportSelection> {
	return exportSelectionSchema.parse(
		await invoke("rekordbox_set_selection", { selection, tagOrder }),
	);
}

// ---- Jellyfin playlists -----------------------------------------------------

/** What a push to Jellyfin did. */
const jellyfinPushSummarySchema = z.object({
	created: int.nonnegative(),
	updated: int.nonnegative(),
	renamed: int.nonnegative(),
	/** Made again for the people now chosen to see them. */
	reshared: int.nonnegative(),
	removed: int.nonnegative(),
	/** Renames, removals and take-overs left for a review. */
	waiting: int.nonnegative(),
	failed: z.array(z.string()),
});
export type JellyfinPushSummary = z.infer<typeof jellyfinPushSummarySchema>;

/** A destination with a Jellyfin server, and what it sends that server. */
const jellyfinDestinationSchema = z.object({
	targetId: int,
	serverName: z.string(),
	selection: exportSelectionSchema,
	/** The last push, at Unix seconds (UTC). */
	lastPush: z.object({ at: int, summary: jellyfinPushSummarySchema }).nullable(),
});
export type JellyfinDestination = z.infer<typeof jellyfinDestinationSchema>;

export async function jellyfinDestinations(): Promise<JellyfinDestination[]> {
	return z.array(jellyfinDestinationSchema).parse(await invoke("jellyfin_destinations"));
}

/** Saves which playlists, tags and smart playlists go to the destination's Jellyfin server. */
export async function setJellyfinSelection(p: {
	targetId: number;
	selection: ExportSelection;
}): Promise<ExportSelection> {
	return exportSelectionSchema.parse(
		await invoke("jellyfin_set_selection", { targetId: p.targetId, selection: p.selection }),
	);
}

/** A playlist the destination's Jellyfin user already has on the server. */
const jellyfinServerPlaylistSchema = z.object({
	id: z.string().min(1),
	name: z.string(),
	songs: int.nonnegative(),
});
export type JellyfinServerPlaylist = z.infer<typeof jellyfinServerPlaylistSchema>;

/** One playlist in the review of a push. */
const jellyfinPlanRowSchema = z.object({
	key: z.string().min(1),
	name: z.string(),
	action: z.enum(["create", "update", "rename", "reshare", "remove", "unchanged"]),
	/** The name on the server before a rename. */
	oldName: z.string().nullable(),
	/** Made outside dubpl8 with the same name: dubpl8 takes it over. */
	adopted: z.boolean(),
	songs: int.nonnegative(),
	added: int.nonnegative(),
	removed: int.nonnegative(),
	/** Chosen songs Jellyfin does not have (not synced, or not scanned yet). */
	leftOut: int.nonnegative(),
});
export type JellyfinPlanRow = z.infer<typeof jellyfinPlanRowSchema>;

/** What sending the chosen playlists would change. Send carries out exactly this. */
export async function jellyfinPlan(
	targetId: number,
	tagOrder: TagOrder,
): Promise<JellyfinPlanRow[]> {
	return z
		.array(jellyfinPlanRowSchema)
		.parse(await invoke("jellyfin_plan", { targetId, tagOrder }));
}

/** Sends the reviewed playlists to Jellyfin. */
export async function pushJellyfin(targetId: number): Promise<JellyfinPushSummary> {
	return jellyfinPushSummarySchema.parse(await invoke("jellyfin_push", { targetId }));
}

/** Fires with the destination's id whenever playlists were sent to its Jellyfin server. */
export function onJellyfinPush(handler: (targetId: number) => void): Promise<() => void> {
	return listen("jellyfin-push", (e) => {
		const parsed = int.safeParse(e.payload);
		if (parsed.success) {
			handler(parsed.data);
		}
	});
}

export async function jellyfinServerPlaylists(targetId: number): Promise<JellyfinServerPlaylist[]> {
	return z
		.array(jellyfinServerPlaylistSchema)
		.parse(await invoke("jellyfin_server_playlists", { targetId }));
}

// ---- smart playlists -----------------------------------------------------

const addedRuleSchema = z.discriminatedUnion("kind", [
	/** On or after this day (unix seconds of its start). */
	z.object({ kind: z.literal("after"), date: int }),
	/** Before this day (unix seconds of its start). */
	z.object({ kind: z.literal("before"), date: int }),
	/** In the last `amount` units, counted back from each export. */
	z.object({
		kind: z.literal("within"),
		amount: int,
		unit: z.enum(["days", "weeks", "months"]),
	}),
]);

export type AddedRule = z.infer<typeof addedRuleSchema>;

/**
 * One test on one field of a song (`docs/plans/filter-builder.md`). A row with nothing filled in
 * (no tags, no names, a range with neither end) asks nothing and is left out.
 */
const ruleRowSchema = z.discriminatedUnion("kind", [
	/** Tags by name (`?<uid>` for one this device does not have); they reach the tags below them. */
	z.object({
		kind: z.literal("tags"),
		match: z.enum(["all", "any", "none"]),
		tags: z.array(z.string()),
		/** Entries of `tags` that leave out the tags below them. */
		tagOnly: z.array(z.string()),
	}),
	/** Any one of the names, ignoring case; `not` keeps the songs that have none of them. */
	z.object({
		kind: z.literal("names"),
		field: z.enum(["artist", "album", "genre", "key"]),
		names: z.array(z.string()),
		not: z.boolean(),
	}),
	/** Between `min` and `max`, both included; an open end is null. */
	z.object({
		kind: z.literal("range"),
		field: z.enum(["bpm", "year"]),
		min: z.number().nullable(),
		max: z.number().nullable(),
	}),
	z.object({ kind: z.literal("added"), when: addedRuleSchema }),
	/** The field has no value (`empty`), or has one. */
	z.object({
		kind: z.literal("empty"),
		field: z.enum(["tags", "genre", "key", "bpm", "year", "analysis"]),
		empty: z.boolean(),
	}),
]);

export type RuleRow = z.infer<typeof ruleRowSchema>;

const smartRulesSchema = z.object({
	/** Whether a song needs every row, or one. */
	match: z.enum(["all", "any"]),
	/** In the user's order, which names the playlist. */
	rows: z.array(ruleRowSchema),
});

/** What a song needs to be in a smart playlist. Rules with no row that asks anything pick every song. */
export type SmartRules = z.infer<typeof smartRulesSchema>;

/** Names a name template; stays the same when the template is renamed or edited. */
export const templateIdSchema = z
	.string()
	.regex(/^[A-Za-z0-9_-]{1,64}$/)
	.brand<"TemplateId">();

export type TemplateId = z.infer<typeof templateIdSchema>;

/** How a smart playlist is named (`smart_name.rs`). */
export const namingSchema = z.discriminatedUnion("kind", [
	/** After the tags its rules ask for, in rule order; with `icons`, tags show their icon. */
	z.object({ kind: z.literal("generated"), icons: z.boolean() }),
	/** After a name template, filled with the tags its rules ask for. */
	z.object({ kind: z.literal("template"), template: templateIdSchema, icons: z.boolean() }),
	/** The name is the user's own. */
	z.object({ kind: z.literal("byHand") }),
]);

export type Naming = z.infer<typeof namingSchema>;

/** A piece of a name: a tag of the rules (by path) with its words, or words. */
export const namePartSchema = z.union([
	z.object({ tag: z.string(), label: z.string() }),
	z.object({ text: z.string() }),
]);

export type NamePart = z.infer<typeof namePartSchema>;

/** A piece of a name template: a slot filled with the rule tags at or below `tag` (a path), or words. */
export const namePieceSchema = z.union([
	z.object({ tag: z.string() }),
	z.object({ text: z.string() }),
]);

export type NamePiece = z.infer<typeof namePieceSchema>;

/** A reusable way to name smart playlists, such as `[Vocals] [Energy] [Genre]`. */
export const nameTemplateSchema = z.object({
	id: templateIdSchema,
	name: z.string().trim().min(1).max(80),
	pieces: z.array(namePieceSchema).refine((pieces) => pieces.some((p) => "tag" in p), {
		message: "Add at least one [tag].",
	}),
});

export type NameTemplate = z.infer<typeof nameTemplateSchema>;

const smartPlaylistFields = {
	id: int,
	/** As text: the name its naming makes now, or the user's own. */
	name: z.string(),
	rules: smartRulesSchema,
	naming: namingSchema,
	/** The name in parts, so its tags can be drawn with their icons. */
	nameParts: z.array(namePartSchema),
};

const smartPlaylistSchema = z.object(smartPlaylistFields);

const smartListingSchema = z.object({ ...smartPlaylistFields, ...sharingFields });

/** A rule-based playlist that belongs to one export destination, never to the library. */
export type SmartPlaylist = z.infer<typeof smartPlaylistSchema>;

/** A smart playlist as the sidebar lists it, with its sharing. */
export type SmartListing = z.infer<typeof smartListingSchema>;

/** A smart playlist as the editor saves it: `name` counts only when the naming is by hand. */
export interface SmartSave {
	id: number;
	name: string;
	rules: SmartRules;
	naming: Naming;
}

export async function smartPlaylists(): Promise<SmartListing[]> {
	return z.array(smartListingSchema).parse(await invoke("smart_playlists"));
}

/**
 * Adds (id 0) or changes a smart playlist. Only its rules and naming are kept; its songs stay
 * live. Returns it with the name its naming makes.
 */
export async function saveSmartPlaylist(playlist: SmartSave): Promise<SmartPlaylist> {
	const sent: SmartSave = {
		id: playlist.id,
		name: playlist.name,
		rules: playlist.rules,
		naming: playlist.naming,
	};
	return smartPlaylistSchema.parse(await invoke("smart_playlist_save", { playlist: sent }));
}

/** The library's name templates, their slots' tags by path. */
export async function nameTemplates(): Promise<NameTemplate[]> {
	return z.array(nameTemplateSchema).parse(await invoke("name_templates"));
}

/** Keeps the name templates (for everyone inside a shared library); playlists named after them follow. */
export async function setNameTemplates(templates: readonly NameTemplate[]): Promise<void> {
	await invoke("set_name_templates", { templates });
}

/** Whether exported names put a tag's emoji in place of its words. */
export async function exportEmoji(): Promise<boolean> {
	return z.boolean().parse(await invoke("export_emoji"));
}

export async function setExportEmoji(on: boolean): Promise<void> {
	await invoke("set_export_emoji", { on });
}

export async function deleteSmartPlaylist(id: number): Promise<void> {
	await invoke("smart_playlist_delete", { id });
}

// ---- smart playlists in folders ----------------------------------------------

/** Names a folder of smart playlists, the same on every device of a shared library. */
export const smartFolderIdSchema = z.string().min(1).brand<"SmartFolderId">();

export type SmartFolderId = z.infer<typeof smartFolderIdSchema>;

const FOLDER_NAME_MAX_CHARS = 80;

/** A folder's name as someone types it: one line, never empty, trimmed. */
export const smartFolderNameSchema = z
	.string()
	.trim()
	.min(1, { message: "Give the folder a name." })
	.refine((name) => [...name].length <= FOLDER_NAME_MAX_CHARS, {
		message: `At most ${FOLDER_NAME_MAX_CHARS} characters.`,
	})
	.refine((name) => !/\p{Cc}/u.test(name), {
		message: "No line breaks or tabs.",
	});

/** How a folder is filled (`smart_tree.rs`). */
export const smartFolderKindSchema = z.discriminatedUnion("kind", [
	/** It holds what is put in it. */
	z.object({ kind: z.literal("hand") }),
	/**
	 * "Group by": it holds a playlist for each tag below these tags (by path), one level of groups
	 * per tag but the last. Nothing can be put in it by hand.
	 */
	z.object({ kind: z.literal("grouped"), by: z.array(z.string()) }),
]);

export type SmartFolderKind = z.infer<typeof smartFolderKindSchema>;

/** A folder someone made. */
export interface SmartFolderNode {
	type: "folder";
	id: SmartFolderId;
	name: string;
	kind: SmartFolderKind;
	scope: Scope;
	children: SmartNode[];
}

/** A tag inside a "Group by" folder that holds more than one playlist; it cannot be edited. */
export interface SmartGroupNode {
	type: "group";
	/** Tells it apart in the whole tree. */
	key: string;
	name: string;
	nameParts: NamePart[];
	children: SmartNode[];
}

/** One of the user's own smart playlists, by its id in `smartPlaylists`. */
export interface SmartListNode {
	type: "list";
	id: number;
	label: string;
	labelParts: NamePart[];
}

/** A playlist a "Group by" folder works out from the library's tags; it cannot be edited. */
export interface SmartComputedNode {
	type: "computed";
	key: ComputedKey;
	/** The last tag picked for it; the folders above it say the rest. */
	name: string;
	nameParts: NamePart[];
	rules: SmartRules;
}

export type SmartNode = SmartFolderNode | SmartGroupNode | SmartListNode | SmartComputedNode;

export const smartTreeSchema: z.ZodType<SmartNode[]> = z.lazy(() =>
	z.array(
		z.discriminatedUnion("type", [
			z.object({
				type: z.literal("folder"),
				id: smartFolderIdSchema,
				name: z.string(),
				kind: smartFolderKindSchema,
				scope: scopeSchema,
				children: smartTreeSchema,
			}),
			z.object({
				type: z.literal("group"),
				key: z.string(),
				name: z.string(),
				nameParts: z.array(namePartSchema),
				children: smartTreeSchema,
			}),
			z.object({
				type: z.literal("list"),
				id: int,
				label: z.string(),
				labelParts: z.array(namePartSchema),
			}),
			z.object({
				type: z.literal("computed"),
				key: computedKeySchema,
				name: z.string(),
				nameParts: z.array(namePartSchema),
				rules: smartRulesSchema,
			}),
		]),
	),
);

/** What can be moved in the tree. */
export type SmartItem = { kind: "folder"; id: SmartFolderId } | { kind: "list"; id: number };

/** Where among what a folder holds something is put. */
export type SmartPlace =
	| { at: "first" }
	| { at: "last" }
	| { at: "before"; item: SmartItem }
	| { at: "after"; item: SmartItem };

/** The library's smart playlists in their folders, each once; the hidden ones are not in it. */
export async function smartTree(tagOrder: TagOrder): Promise<SmartNode[]> {
	return smartTreeSchema.parse(await invoke("smart_tree", { tagOrder }));
}

/** Makes a folder, last in `parent` (a hand-made folder) or at the top. */
export async function createSmartFolder(
	name: string,
	kind: SmartFolderKind,
	parent: SmartFolderId | null = null,
): Promise<SmartFolderId> {
	const sent = { name: smartFolderNameSchema.parse(name), kind, parent };
	return smartFolderIdSchema.parse(await invoke("smart_folder_create", sent));
}

export async function renameSmartFolder(id: SmartFolderId, name: string): Promise<void> {
	await invoke("smart_folder_rename", { id, name: smartFolderNameSchema.parse(name) });
}

/** Sets the tags (by path, in order) a "Group by" folder groups by: at least one, each once. */
export async function setSmartFolderGroupBy(
	id: SmartFolderId,
	by: readonly string[],
): Promise<void> {
	await invoke("smart_folder_set_group_by", { id, by });
}

/** Deletes a folder; what was put in it moves to where the folder was. */
export async function deleteSmartFolder(id: SmartFolderId): Promise<void> {
	await invoke("smart_folder_delete", { id });
}

/**
 * Puts a smart playlist or a folder in `parent` (`null` for the top), at `place` among what is
 * there. Refused: into a "Group by" folder, and a folder into itself.
 */
export async function moveSmartItem(
	item: SmartItem,
	parent: SmartFolderId | null,
	place: SmartPlace,
): Promise<void> {
	await invoke("smart_item_move", { item, parent, place });
}

// ---- sharing: clashes, share, make private, hide ----------------------------

/** What an item is: how the backend names the three kinds that can be shared. */
export type ItemKind = "tag" | "playlist" | "smart_playlist";

const localTagUseSchema = z.object({ id: int, tag: z.string(), songs: int });

/** A local tag that a shared smart playlist would use. */
export type LocalTagUse = z.infer<typeof localTagUseSchema>;

export type TagChoice = "share" | "remove";

const sharePreviewSchema = z.object({
	name: z.string(),
	songs: int,
	localTags: z.array(localTagUseSchema),
});

export type SharePreview = z.infer<typeof sharePreviewSchema>;

/** What sharing a local item would send; nothing leaves the device before the user confirms. */
export async function sharePreview(kind: ItemKind, id: number): Promise<SharePreview> {
	return sharePreviewSchema.parse(await invoke("share_preview", { kind, id }));
}

/** Makes a local item shared. `tags` says what to do with each local tag a smart playlist uses. */
export async function shareItem(
	kind: ItemKind,
	id: number,
	tags: Record<string, TagChoice> = {},
): Promise<void> {
	await invoke("share_item", { kind, id, tags });
}

const privatePreviewSchema = z.object({
	name: z.string(),
	usedBy: z.array(z.string()),
	/** What is shared in a folder: it leaves the folder and stays shared. */
	movesOut: z.array(z.string()),
});

export type PrivatePreview = z.infer<typeof privatePreviewSchema>;

export async function privatePreview(kind: ItemKind, id: number): Promise<PrivatePreview> {
	return privatePreviewSchema.parse(await invoke("private_preview", { kind, id }));
}

/** Everyone else loses the item; this device keeps a local copy. */
export async function makePrivate(kind: ItemKind, id: number, removeRules: boolean): Promise<void> {
	await invoke("make_private", { kind, id, removeRules });
}

/** What sharing a folder of smart playlists would send. */
export async function smartFolderSharePreview(id: SmartFolderId): Promise<SharePreview> {
	return sharePreviewSchema.parse(await invoke("smart_folder_share_preview", { id }));
}

/** Makes a folder shared. `tags` says what to do with each local tag it groups by. */
export async function shareSmartFolder(
	id: SmartFolderId,
	tags: Record<string, TagChoice> = {},
): Promise<void> {
	await invoke("smart_folder_share", { id, tags });
}

export async function smartFolderPrivatePreview(id: SmartFolderId): Promise<PrivatePreview> {
	return privatePreviewSchema.parse(await invoke("smart_folder_private_preview", { id }));
}

/** Everyone else loses the folder; this device keeps it. What is shared in it leaves it. */
export async function makeSmartFolderPrivate(id: SmartFolderId): Promise<void> {
	await invoke("smart_folder_make_private", { id });
}

export async function setItemHidden(kind: ItemKind, id: number, hidden: boolean): Promise<void> {
	await invoke("set_item_hidden", { kind, id, hidden });
}

/** Gives a tag an icon shown in place of its name; `null` takes it away. */
export async function setTagIcon(id: number, icon: TagIcon | null): Promise<void> {
	await invoke("set_tag_icon", { id, icon: icon === null ? null : tagIconSchema.parse(icon) });
}

/** Sets the name an item is exported as; `null` goes back to its own name. */
export async function setExportName(
	kind: ItemKind,
	id: number,
	name: ExportName | null,
): Promise<void> {
	await invoke("set_export_name", {
		kind,
		id,
		name: name === null ? null : exportNameSchema.parse(name),
	});
}

/** Local tags the rules use, for a smart playlist that is shared. */
export async function smartLocalTags(rules: SmartRules): Promise<LocalTagUse[]> {
	return z.array(localTagUseSchema).parse(await invoke("smart_local_tags", { rules }));
}

const clashSideSchema = z.object({
	uid: z.string(),
	id: int,
	scope: scopeSchema,
	name: z.string(),
	songs: int,
});

const clashSchema = z.object({
	id: int,
	kind: z.enum(["tag", "playlist", "smart_playlist"]),
	name: z.string(),
	keeps: clashSideSchema,
	held: clashSideSchema,
});

/** Two items with one name: the one that has the name, and the one shown under a held name. */
export type Clash = z.infer<typeof clashSchema>;

export async function listClashes(): Promise<Clash[]> {
	return z.array(clashSchema).parse(await invoke("list_clashes"));
}

const deletedItemSchema = z.object({
	kind: z.enum(["tag", "playlist", "smart_playlist"]),
	uid: z.string(),
	name: z.string(),
	/** "This device", a member's name, or "Another device". */
	by: z.string(),
	/** Unix seconds. */
	at: int,
	songs: int,
});

/** A shared item someone deleted in the last 90 days. */
export type DeletedItem = z.infer<typeof deletedItemSchema>;

export async function listRecentlyDeleted(): Promise<DeletedItem[]> {
	return z.array(deletedItemSchema).parse(await invoke("list_recently_deleted"));
}

/** Brings a deleted item back with its old uid and songs; everyone gets it at their next sync. */
export async function restoreDeleted(kind: ItemKind, uid: string): Promise<void> {
	await invoke("restore_deleted", { kind, uid });
}

const combinePreviewSchema = z.object({ sharesLocal: z.boolean(), songs: int, name: z.string() });

export type CombinePreview = z.infer<typeof combinePreviewSchema>;

export async function clashCombinePreview(id: number): Promise<CombinePreview> {
	return combinePreviewSchema.parse(await invoke("clash_combine_preview", { id }));
}

export type ClashChoice = "combine" | "renameKeeps" | "renameHeld";

export async function resolveClash(
	id: number,
	choice: ClashChoice,
	newName?: string,
): Promise<void> {
	await invoke("resolve_clash", { id, choice, newName: newName ?? null });
}

const smartPreviewSchema = z.object({
	trackIds: z.array(int),
	durationMs: int,
	bytes: int,
});

export type SmartPreview = z.infer<typeof smartPreviewSchema>;

/** The songs a rule set picks right now. */
export async function smartPlaylistPreview(rules: SmartRules): Promise<SmartPreview> {
	return smartPreviewSchema.parse(await invoke("smart_playlist_preview", { rules }));
}

// ---- file browser ---------------------------------------------------------

const fsEntrySchema = z.object({
	name: z.string(),
	isDir: z.boolean(),
	size: z.number(),
	modified: int.nullable(),
});

export type FsEntry = z.infer<typeof fsEntrySchema>;

/** Lists a folder inside the library (folders first). */
export async function fsList(path: string): Promise<FsEntry[]> {
	return z.array(fsEntrySchema).parse(await invoke("fs_list", { path }));
}

/** The text on the system clipboard; empty when it holds none. */
export async function clipboardReadText(): Promise<string> {
	return z.string().parse(await invoke("clipboard_read_text"));
}

// ---- file picker ----------------------------------------------------------

const pickerPlaceSchema = z.object({
	kind: z.enum(["home", "desktop", "documents", "downloads", "music", "volume"]),
	name: z.string(),
	path: z.string().min(1),
});

/** A folder the file picker offers in its sidebar: one of the user's own, or a disk. */
export type PickerPlace = z.infer<typeof pickerPlaceSchema>;

export async function pickerPlaces(): Promise<PickerPlace[]> {
	return z.array(pickerPlaceSchema).parse(await invoke("picker_places"));
}

const pickerListingSchema = z.object({
	path: z.string().min(1),
	/** From the disk's top folder down to the folder itself. */
	crumbs: z.array(z.object({ name: z.string(), path: z.string().min(1) })).min(1),
	entries: z.array(fsEntrySchema),
});

export type PickerListing = z.infer<typeof pickerListingSchema>;

/** Lists any folder on this computer (folders first), for the file picker. */
export async function pickerList(path: string): Promise<PickerListing> {
	return pickerListingSchema.parse(await invoke("picker_list", { path }));
}

/** Makes an empty folder; returns its path. Fails when the name is taken. */
export async function pickerMakeDir(parent: string, name: string): Promise<string> {
	return z
		.string()
		.min(1)
		.parse(await invoke("picker_make_dir", { parent, name }));
}

/** The bytes of a JPEG or PNG file, for a cover. */
export async function pickerReadImage(path: string): Promise<Uint8Array<ArrayBuffer>> {
	const bytes = z.instanceof(ArrayBuffer).parse(await invoke("picker_read_image", { path }));
	return new Uint8Array(bytes);
}

/** Asks for a picture on this computer to use as a cover. Returns null if cancelled. */
export function pickCoverFile(extensions: readonly string[]): Promise<string | null> {
	return pickPath({
		kind: "file",
		purpose: "cover",
		title: "Choose a picture for the cover",
		confirmLabel: "Use this picture",
		extensions,
	});
}

const remoteEntrySchema = z.object({
	name: z.string(),
	isDir: z.boolean(),
	size: int.nullable(),
	modified: int.nullable(),
});

/**
 * Lists one folder of a destination (`rel` is relative to the destination folder), folders first,
 * in the same shape as {@link fsList}.
 */
export async function remoteList(targetId: number, rel: string[]): Promise<FsEntry[]> {
	const raw = z.array(remoteEntrySchema).parse(await invoke("remote_list", { targetId, rel }));
	return raw.map((e) => ({ ...e, size: e.size ?? 0 }));
}

const dirSizesSchema = z.record(z.string(), int);

/** Total size of each subfolder of a library folder, by name. Slower than {@link fsList}. */
export async function fsDirSizes(path: string): Promise<Record<string, number>> {
	return dirSizesSchema.parse(await invoke("fs_dir_sizes", { path }));
}

/** Total size of each subfolder of a destination folder, by name. */
export async function remoteDirSizes(
	targetId: number,
	rel: string[],
): Promise<Record<string, number>> {
	return dirSizesSchema.parse(await invoke("remote_dir_sizes", { targetId, rel }));
}

/** Creates a folder and returns its path. */
export async function fsMakeDir(parent: string, name: string): Promise<string> {
	return z.string().parse(await invoke("fs_make_dir", { parent, name }));
}

/** Renames in place and returns the new path. */
export async function fsRename(path: string, newName: string): Promise<string> {
	return z.string().parse(await invoke("fs_rename", { path, newName }));
}

/** Copies into `dest`; a name already taken there gets " copy" added. Returns the new paths. */
export async function fsCopy(paths: string[], dest: string): Promise<string[]> {
	return z.array(z.string()).parse(await invoke("fs_copy", { paths, dest }));
}

/** Shows a file or folder of the library selected in Finder. */
export async function fsReveal(path: string): Promise<void> {
	await invoke("fs_reveal", { path });
}

/** Moves to the system Trash. */
export async function fsTrash(paths: string[]): Promise<void> {
	await invoke("fs_trash", { paths });
}

/** Takes back files and folders the app just made. No other device is told to remove a song. */
export async function fsUndoCreate(paths: string[]): Promise<void> {
	await invoke("fs_undo_create", { paths });
}

/** Moves files and folders into `dest`. Fails without changing anything on a name clash. */
export async function fsMove(paths: string[], dest: string): Promise<void> {
	await invoke("fs_move", { paths, dest });
}

/** The layout of the library database (`db::SchemaVersion`). */
const schemaVersionSchema = z.number().int().nonnegative().brand<"SchemaVersion">();

export const newerLibrarySchema = z
	.object({ found: schemaVersionSchema, supported: schemaVersionSchema })
	.nullable();

/** Set when a newer dubpl8 set up the library database, so this one did not open it. */
export type NewerLibrary = NonNullable<z.infer<typeof newerLibrarySchema>>;

export async function newerLibrary(): Promise<NewerLibrary | null> {
	return newerLibrarySchema.parse(await invoke("newer_library"));
}

/** Opens System Settings at Full Disk Access (macOS). */
export async function openPrivacySettings(): Promise<void> {
	await invoke("open_privacy_settings");
}

// ---- library health -------------------------------------------------------

const auditIssueSchema = z.object({
	path: z.string(),
	kind: z.enum(["notMp3", "tagVersion", "misplaced"]),
	message: z.string(),
	fixable: z.boolean(),
	/** Set when the user can fix it by typing the missing artist and/or album. */
	place: z.object({ artist: z.string().nullable(), album: z.string().nullable() }).nullable(),
});

export type AuditIssue = z.infer<typeof auditIssueSchema>;

const fixReportSchema = z.object({
	fixed: int,
	failed: z.array(z.object({ path: z.string(), error: z.string() })),
});

export type FixReport = z.infer<typeof fixReportSchema>;

/** Files that break the library conventions (MP3 only, ID3v2.3, Artist/Album layout). */
export async function auditLibrary(): Promise<AuditIssue[]> {
	return z.array(auditIssueSchema).parse(await invoke("audit_library"));
}

/** Files one song under an artist and album the user typed, creating the folders. */
export async function auditPlace(path: string, artist: string, album: string): Promise<void> {
	await invoke("audit_place", { path, artist, album });
}

/** Fixes each file; one failing file never stops or undoes the others. */
export async function auditFix(paths: string[]): Promise<FixReport> {
	return fixReportSchema.parse(await invoke("audit_fix", { paths }));
}

// ---- tag editor --------------------------------------------------------------

/** Adds a value to a tag field's pick list before any song uses it. */
export async function tagValueCreate(field: string, value: string): Promise<void> {
	await invoke("tag_value_create", { field, value });
}

/** Rewrites every song holding a value in `from` to hold `to` instead; `null` removes it. */
export async function tagValuesMigrate(
	field: string,
	from: string[],
	to: string | null,
): Promise<FixReport> {
	return fixReportSchema.parse(await invoke("tag_values_migrate", { field, from, to }));
}

const tagViewSchema = z.object({
	count: int,
	fields: z.record(z.string(), z.object({ value: z.string().nullable(), mixed: z.boolean() })),
});

export type TagView = z.infer<typeof tagViewSchema>;

/** A song or folder, or several of them (e.g. every song of an album). */
export type TagPaths = string | readonly string[];

const asPaths = (p: TagPaths): string[] => (typeof p === "string" ? [p] : [...p]);

/** Tags shared by every song at or under `path` (songs and/or folders). */
export async function tagsRead(path: TagPaths): Promise<TagView> {
	return tagViewSchema.parse(await invoke("tags_read", { paths: asPaths(path) }));
}

/** Writes `edits` (field to value; empty clears) to every song at or under `path`. */
export async function tagsWrite(path: TagPaths, edits: Record<string, string>): Promise<FixReport> {
	return fixReportSchema.parse(await invoke("tags_write", { paths: asPaths(path), edits }));
}

/** Writes different edits to several songs at once (one rescan). */
export async function tagsWriteMany(
	items: { path: string; edits: Record<string, string> }[],
): Promise<FixReport> {
	return fixReportSchema.parse(await invoke("tags_write_many", { items }));
}

const coverBackupSchema = z.string().brand<"CoverBackup">();

const coverReportSchema = fixReportSchema.extend({
	/** What each rewritten song held before, to put it back with. */
	previous: z.array(
		z.object({
			path: z.string(),
			/** The saved picture; null when the song had no front cover. */
			backup: coverBackupSchema.nullable(),
		}),
	),
});

export type CoverReport = z.infer<typeof coverReportSchema>;
export type PreviousCover = CoverReport["previous"][number];

/** Puts back the covers a cover change replaced. */
export async function tagsRestoreCovers(previous: readonly PreviousCover[]): Promise<FixReport> {
	return fixReportSchema.parse(await invoke("tags_restore_covers", { previous }));
}

/**
 * Sets the front cover of every song at or under `path`, from JPEG/PNG bytes. The covers it
 * replaces are backed up first.
 */
export async function tagsSetCover(path: TagPaths, image: Uint8Array): Promise<CoverReport> {
	return coverReportSchema.parse(
		await invoke("tags_set_cover", image, {
			headers: { "x-paths": encodeURIComponent(JSON.stringify(asPaths(path))) },
		}),
	);
}

const tagValuesSchema = z.array(z.object({ value: z.string(), count: int }));

export type TagValue = z.infer<typeof tagValuesSchema>[number];

/** Values already used in the library for a tag field, most used first. */
export async function tagValues(field: string): Promise<TagValue[]> {
	return tagValuesSchema.parse(await invoke("tag_values", { field }));
}

const previewSchema = z.object({
	total: int,
	files: z.array(
		z.object({
			path: z.string(),
			changes: z.array(
				z.object({ field: z.string(), from: z.string().nullable(), to: z.string().nullable() }),
			),
		}),
	),
});

export type TagPreview = z.infer<typeof previewSchema>;

/** What a tag edit would change in each song, without writing anything. */
export async function tagsPreview(
	path: TagPaths,
	edits: Record<string, string>,
): Promise<TagPreview> {
	return previewSchema.parse(await invoke("tags_preview", { paths: asPaths(path), edits }));
}

/**
 * A recording in the source that knows it: MusicBrainz's UUID, or for Discogs a release and a
 * track's place on it, as `discogs-<release>-<place>`.
 */
export const recordingIdSchema = z
	.union([z.guid(), z.string().regex(/^discogs-\d+-\d+$/)])
	.brand<"RecordingId">();
/** A release in the source that knows it: MusicBrainz's UUID, or `discogs-<number>`. */
export const releaseIdSchema = z
	.union([z.guid(), z.string().regex(/^discogs-\d+$/)])
	.brand<"ReleaseId">();

const lookupCandidateSchema = z.object({
	recording: recordingIdSchema,
	release: releaseIdSchema.nullable(),
	/** How sure the match is, 0 to 100. */
	confidence: int.min(0).max(100),
	/** Sure enough, and ahead of every other candidate, to be offered ready to apply. */
	likely: z.boolean(),
	/** Every tag this match knows, by tag editor field. */
	fields: z.record(z.string(), z.string()),
	/** The tags that differ from the song's own; `from` is null where the song has none. */
	changes: z.array(
		z.object({ field: z.string(), from: z.string().nullable(), to: z.string().nullable() }),
	),
	/** The release whose front cover this match can give; only for a song that has no cover. */
	cover: releaseIdSchema.nullable(),
});

export type ReleaseId = z.infer<typeof releaseIdSchema>;

export type LookupCandidate = z.infer<typeof lookupCandidateSchema>;

const songLookupSchema = z.object({
	path: z.string(),
	/** The file already holds a cover, so a cover from a match would replace it. */
	hasCover: z.boolean(),
	outcome: z.discriminatedUnion("kind", [
		z.object({ kind: z.literal("matched"), candidates: z.array(lookupCandidateSchema).min(1) }),
		z.object({ kind: z.literal("noMatch") }),
		z.object({ kind: z.literal("notEnoughTags") }),
		z.object({ kind: z.literal("failed"), message: z.string() }),
	]),
});

export type SongLookup = z.infer<typeof songLookupSchema>;

/**
 * Looks up every song at or under `path` in MusicBrainz and says which tags each match would
 * give. Nothing is written. `refresh` asks again even where an answer is saved. Fails while the
 * `lookup` service is off.
 */
export async function tagsLookup(path: TagPaths, refresh: boolean): Promise<SongLookup[]> {
	return z
		.array(songLookupSchema)
		.parse(await invoke("tags_lookup", { paths: asPaths(path), refresh }));
}

/** Whether a Discogs token is saved, which is what makes lookups ask Discogs as well. */
export async function discogsTokenSaved(): Promise<boolean> {
	return z.boolean().parse(await invoke("discogs_token_saved"));
}

/** Saves a Discogs token in the keychain. Fails when Discogs does not accept it. */
export async function discogsTokenSave(token: string): Promise<void> {
	await invoke("discogs_token_save", { token });
}

export async function discogsTokenForget(): Promise<void> {
	await invoke("discogs_token_forget");
}

/** Stops the running lookup after the song in progress; it returns the songs done so far. */
export async function cancelTagLookup(): Promise<void> {
	await invoke("cancel_tag_lookup");
}

/**
 * Fetches the front cover of `release` and sets it on every song at or under `path`, in place
 * of any cover they have.
 */
export async function tagsLookupCover(path: TagPaths, release: ReleaseId): Promise<CoverReport> {
	return coverReportSchema.parse(
		await invoke("tags_lookup_cover", { paths: asPaths(path), release }),
	);
}

const coverSearchSchema = z.object({
	/** The album and artist that were searched for. */
	album: z.string(),
	artist: z.string(),
	/** Releases of that album. Whether one has a cover shows only when its picture loads. */
	options: z.array(
		z.object({
			release: releaseIdSchema,
			title: z.string(),
			artist: z.string(),
			year: int.nullable(),
			country: z.string().nullable(),
			format: z.string().nullable(),
		}),
	),
});

export type CoverSearch = z.infer<typeof coverSearchSchema>;
export type CoverOption = CoverSearch["options"][number];

/**
 * Finds releases of the album the songs at or under `path` belong to, to choose a cover from.
 * Sends the album's name and artist to MusicBrainz, and to Discogs when a token is saved. Fails while the `lookup` service is off.
 */
export async function coverSearch(path: TagPaths, refresh: boolean): Promise<CoverSearch> {
	return coverSearchSchema.parse(await invoke("cover_search", { paths: asPaths(path), refresh }));
}

/** Where to load a small picture of a release's front cover from, to show before applying. */
export function lookupCoverUrl(release: ReleaseId): string {
	return convertFileSrc(release, "lookup-cover");
}

const lookupProgressSchema = z.object({ done: int, total: int });

export type LookupProgress = z.infer<typeof lookupProgressSchema>;

/** Subscribes to tag lookup progress; returns an unsubscribe function. */
export function onLookupProgress(handler: (p: LookupProgress) => void): Promise<() => void> {
	return listen("lookup-progress", (e) => {
		const parsed = lookupProgressSchema.safeParse(e.payload);
		if (parsed.success) {
			handler(parsed.data);
		}
	});
}

const libraryViewSchema = z.enum(["albums", "songs", "artists"]);
export type LibraryView = z.infer<typeof libraryViewSchema>;

/** Library tab last used; kept in the database so it is open again after leaving Library. */
export async function getLibraryView(): Promise<LibraryView> {
	const raw = z
		.string()
		.nullable()
		.parse(await invoke("get_library_view"));
	const parsed = libraryViewSchema.safeParse(raw);
	return parsed.success ? parsed.data : "albums";
}

export async function setLibraryView(view: LibraryView): Promise<void> {
	await invoke("set_library_view", { view });
}

const panelTabsSchema = z.object({
	song: z.enum(["grid", "metadata"]).catch("grid"),
	album: z.enum(["songs", "metadata"]).catch("songs"),
});
export type PanelTabs = z.infer<typeof panelTabsSchema>;
export const DEFAULT_PANEL_TABS: PanelTabs = { song: "grid", album: "songs" };

/** Tabs last picked in the song and album views; kept in the database. */
export async function getPanelTabs(): Promise<PanelTabs> {
	const raw = z
		.string()
		.nullable()
		.parse(await invoke("get_panel_tabs"));
	try {
		const parsed = panelTabsSchema.safeParse(raw === null ? {} : JSON.parse(raw));
		return parsed.success ? parsed.data : DEFAULT_PANEL_TABS;
	} catch {
		return DEFAULT_PANEL_TABS;
	}
}

export async function setPanelTabs(tabs: PanelTabs): Promise<void> {
	await invoke("set_panel_tabs", { tabs: JSON.stringify(tabs) });
}

/** A display preference (e.g. how a list is sorted), kept in the database as JSON. */
export async function getUiSetting(name: string): Promise<unknown> {
	const raw = z
		.string()
		.nullable()
		.parse(await invoke("get_ui_setting", { name }));
	try {
		return raw === null ? null : JSON.parse(raw);
	} catch {
		return null;
	}
}

export async function setUiSetting(name: string, value: unknown): Promise<void> {
	await invoke("set_ui_setting", { name, value: JSON.stringify(value) });
}

const tagClipboardSchema = z.object({
	from: z.string(),
	values: z.record(z.string(), z.string()),
});

export type TagClipboard = z.infer<typeof tagClipboardSchema>;

/** Tags copied in the Files view; kept in the database so they survive switching views. */
export async function getTagClipboard(): Promise<TagClipboard | null> {
	const raw = z
		.string()
		.nullable()
		.parse(await invoke("get_tag_clipboard"));
	if (raw === null) {
		return null;
	}
	const parsed = tagClipboardSchema.safeParse(JSON.parse(raw));
	return parsed.success ? parsed.data : null;
}

export async function setTagClipboard(clip: TagClipboard | null): Promise<void> {
	await invoke("set_tag_clipboard", { json: clip === null ? null : JSON.stringify(clip) });
}

// ---- import from downloads ---------------------------------------------------

const sourceRefSchema = z.object({ path: z.string(), entry: z.string().nullable() });
export type SourceRef = z.infer<typeof sourceRefSchema>;

const importTrackSchema = z.object({
	src: sourceRefSchema,
	file: z.string(),
	title: z.string(),
	artist: z.string(),
	size: z.number(),
	status: z.enum(["new", "inLibrary", "duplicate", "sameAudio"]),
	/** For "sameAudio": the library song whose audio this file holds. */
	sameAs: z.string().nullish(),
	album: z.string().nullish(),
	track: int.nullish(),
	disc: int.nullish(),
	year: z.string().nullish(),
	genre: z.string().nullish(),
	label: z.string().nullish(),
	bpm: z.string().nullish(),
	key: z.string().nullish(),
	durationMs: int.nullish(),
	/** kbps. */
	bitrate: int.nullish(),
	sampleRate: int.nullish(),
	/** The file carries its own cover picture. */
	hasArt: z.boolean(),
});

const importGroupSchema = z.object({
	id: int,
	kind: z.enum(["album", "single"]),
	origin: z.string(),
	fromZip: z.boolean(),
	modified: int,
	artist: z.string(),
	album: z.string(),
	tracks: z.array(importTrackSchema),
	images: z.array(sourceRefSchema),
});

const importScanSchema = z.object({
	groups: z.array(importGroupSchema),
	alreadyInLibrary: int,
	errors: int,
});

export type ImportTrack = z.infer<typeof importTrackSchema>;
export type ImportGroup = z.infer<typeof importGroupSchema>;
export type ImportScan = z.infer<typeof importScanSchema>;

const importReportSchema = z.object({
	imported: int,
	images: int,
	/** Of the songs imported, those converted from AAC to MP3. */
	converted: z.array(z.object({ source: z.string(), size: int, dest: z.string() })),
	/** Songs given a cover fetched from Apple. */
	covers: int,
	failed: z.array(z.object({ file: z.string(), error: z.string() })),
});

export type ImportReport = z.infer<typeof importReportSchema>;

export interface ImportRequest {
	artist: string;
	album: string;
	tracks: SourceRef[];
	images: SourceRef[];
}

const importFolderIdSchema = int.brand<"ImportFolderId">();
export type ImportFolderId = z.infer<typeof importFolderIdSchema>;

/** A folder music is imported from, and how its songs come in. */
const importFolderSchema = z.object({
	id: importFolderIdSchema,
	path: z.string(),
	/** Switched off: kept with its settings and history, but not read. */
	enabled: z.boolean(),
	/** AAC (.m4a) songs are converted to 320 kbps MP3 as they come in. */
	convertAac: z.boolean(),
	/** Every new song is imported without asking, whenever the folder is looked at. */
	autoImport: z.boolean(),
});

export type ImportFolder = z.infer<typeof importFolderSchema>;

/** Whose runs an import folder's history lists. */
export const importActivitySource = (id: ImportFolderId): ActivitySource => `import:${id}`;

/** Every import folder. */
export async function importFolders(): Promise<ImportFolder[]> {
	return z.array(importFolderSchema).parse(await invoke("import_folders"));
}

export async function importAddFolder(
	path: string,
	options: { convertAac: boolean; autoImport: boolean },
): Promise<ImportFolder> {
	return importFolderSchema.parse(await invoke("import_add_folder", { path, ...options }));
}

/** Saves a folder's switch and options; its path stays. */
export async function importUpdateFolder(folder: ImportFolder): Promise<void> {
	await invoke("import_update_folder", { folder });
}

/** Stops importing from a folder; its files are never touched. */
export async function importRemoveFolder(id: ImportFolderId): Promise<void> {
	await invoke("import_remove_folder", { id });
}

/** Moves files, zips or folders inside an import folder to the Trash. */
export async function importTrash(folder: ImportFolderId, paths: string[]): Promise<void> {
	await invoke("import_trash", { folder, paths });
}

export function pickImportFolder(): Promise<string | null> {
	return pickPath({
		kind: "folder",
		purpose: "import",
		title: "Choose a folder to import from",
		confirmLabel: "Import from this folder",
	});
}

/**
 * Finds music in a folder (zips included) that is not in the library yet. Files unchanged since
 * the last scan come from a cache; `fresh` ignores it and reads everything again.
 */
export async function importScan(folder: ImportFolderId, fresh = false): Promise<ImportScan> {
	return importScanSchema.parse(await invoke("import_scan", { folder, fresh }));
}

/** Brings the chosen tracks into the library as Artist/Album, as the folder says. */
export async function importRun(
	folder: ImportFolderId,
	groups: ImportRequest[],
): Promise<ImportReport> {
	return importReportSchema.parse(await invoke("import_run", { folder, groups }));
}

/** What the last scan of a folder found, from the cache alone (instant). Null if never scanned. */
export async function importCached(folder: ImportFolderId): Promise<ImportScan | null> {
	return importScanSchema.nullable().parse(await invoke("import_cached", { folder }));
}

/** A local file the player can stream for an import candidate (zip entries are extracted first). */
export async function importPreview(folder: ImportFolderId, src: SourceRef): Promise<string> {
	return z.string().parse(await invoke("import_preview", { folder, src }));
}

/** Subscribes to a folder that imports everything having brought songs in. */
export function onImportFolderChanged(handler: () => void): Promise<() => void> {
	return listen("import-folder-changed", () => handler());
}

const importProgressSchema = z.object({
	phase: z.enum(["listing", "library", "checking", "tags"]),
	done: int,
	total: int,
});

export type ImportProgress = z.infer<typeof importProgressSchema>;

/** Subscribes to import-scan progress; returns an unsubscribe function. */
export function onImportProgress(handler: (p: ImportProgress) => void): Promise<() => void> {
	return listen("import-progress", (e) => {
		const parsed = importProgressSchema.safeParse(e.payload);
		if (parsed.success) {
			handler(parsed.data);
		}
	});
}

// ---- CDJ USB drives ---------------------------------------------------------

const usbDriveSchema = z.object({
	/** Stays the same when the drive is renamed or plugged in again. */
	id: z.string(),
	name: z.string(),
	mount: z.string(),
	filesystem: z.string(),
	totalBytes: int,
	freeBytes: int,
	writable: z.boolean(),
	/** Has a rekordbox Device Library (`PIONEER/rekordbox/export.pdb`). */
	hasLibrary: z.boolean(),
	/** Also has rekordbox's newer OneLibrary database, read by CDJ-3000X, Opus Quad, XDJ-AZ. */
	hasOneLibrary: z.boolean(),
});

export type UsbDrive = z.infer<typeof usbDriveSchema>;

const usbTrackSchema = z.object({
	id: int,
	title: z.string(),
	artist: z.string(),
	album: z.string(),
	genre: z.string(),
	key: z.string(),
	comment: z.string(),
	/** Relative to the drive root, e.g. "/Contents/Artist/Album/song.mp3". */
	path: z.string(),
	analyzePath: z.string(),
	dateAdded: z.string(),
	durationSecs: int,
	/** BPM × 100; 0 when unknown. */
	tempo: int,
	bitrate: int,
	sampleRate: int,
	fileSize: int,
	year: int,
	trackNumber: int,
	fileType: int,
	artworkId: int,
});

export type UsbTrack = z.infer<typeof usbTrackSchema>;

const usbPlaylistSchema = z.object({
	id: int,
	/** 0 at the top level. */
	parentId: int,
	name: z.string(),
	isFolder: z.boolean(),
	sortOrder: int,
	trackIds: z.array(int),
});

export type UsbPlaylist = z.infer<typeof usbPlaylistSchema>;

const usbLibrarySchema = z.object({
	tracks: z.array(usbTrackSchema),
	playlists: z.array(usbPlaylistSchema),
	artwork: z.array(z.tuple([int, z.string()])),
});

export type UsbLibrary = z.infer<typeof usbLibrarySchema>;

export async function usbDrives(): Promise<UsbDrive[]> {
	return z.array(usbDriveSchema).parse(await invoke("usb_drives"));
}

/** Asks for a drive in the phone's own picker; it is listed from then on. Null when cancelled. */
export async function pickUsbDrive(): Promise<UsbDrive | null> {
	return usbDriveSchema.nullable().parse(await invoke("phone_pick_drive"));
}

/** Stops listing a drive picked with `pickUsbDrive`. */
export async function forgetUsbDrive(mount: string): Promise<void> {
	await invoke("phone_forget_drive", { mount });
}

/** A picture picked in the phone's own picker, always a JPEG; null when cancelled. */
export async function pickPhonePicture(): Promise<Blob | null> {
	const bytes = z.instanceof(ArrayBuffer).parse(await invoke("phone_pick_picture"));
	return bytes.byteLength > 0 ? new Blob([bytes], { type: "image/jpeg" }) : null;
}

/** A library on a drive that can be browsed, besides its main list. */
export const USB_LIBRARY_FORMATS = [
	"deviceLibrary",
	"oneLibrary",
	"serato",
	"virtualDj",
	"gemini",
	"playlistFolders",
] as const;

export type UsbLibraryFormat = (typeof USB_LIBRARY_FORMATS)[number];

/**
 * A library on a drive: its main list (rekordbox's, or dubpl8's own) without `format`, else the
 * one in that format, with each song's details from the main list.
 */
export async function usbLibrary(mount: string, format?: UsbLibraryFormat): Promise<UsbLibrary> {
	return usbLibrarySchema.parse(await invoke("usb_library", { mount, format: format ?? null }));
}

/** A change to the playlists on a drive. Positions are 0-based places in the playlist. */
export type UsbEdit =
	| { kind: "rename"; id: number; name: string }
	| { kind: "delete"; id: number }
	| { kind: "create"; parentId: number; name: string; folder: boolean }
	| { kind: "move"; id: number; parentId: number }
	| { kind: "removeTracks"; playlistId: number; positions: number[] };

const usbEditOutcomeSchema = z.object({
	library: usbLibrarySchema,
	/** The new playlist or folder, for a "create". */
	created: int.nullable(),
});

export type UsbEditOutcome = z.infer<typeof usbEditOutcomeSchema>;

/**
 * Moves the drive's rekordbox libraries, analysis files, artwork and exported songs to its
 * Trash. Returns how many folders moved.
 */
export async function usbReset(mount: string): Promise<number> {
	return int.parse(await invoke("usb_reset", { mount }));
}

/** Unmounts the drive so it can be unplugged. */
export async function usbEject(mount: string): Promise<void> {
	await invoke("usb_eject", { mount });
}

/** Opens the drive in Finder. */
export async function usbReveal(mount: string): Promise<void> {
	await invoke("usb_reveal", { mount });
}

const usbBackupsSchema = z.object({
	count: int,
	bytes: int,
	/** Folder name of the newest backup, e.g. "2026-11-15-221530". */
	latest: z.string().nullable(),
});

export type UsbBackups = z.infer<typeof usbBackupsSchema>;

/** Copies of earlier libraries dubpl8 kept on the drive (in `PIONEER/manplay-backup`). */
export async function usbBackups(mount: string): Promise<UsbBackups> {
	return usbBackupsSchema.parse(await invoke("usb_backups", { mount }));
}

/** Deletes all but the newest `keep` library backups; returns what is left. */
export async function usbDeleteBackups(mount: string, keep: number): Promise<UsbBackups> {
	return usbBackupsSchema.parse(await invoke("usb_delete_backups", { mount, keep }));
}

/** Edits the drive's rekordbox playlists and returns its library as it is now. */
export async function usbEditPlaylists(mount: string, edit: UsbEdit): Promise<UsbEditOutcome> {
	return usbEditOutcomeSchema.parse(await invoke("usb_edit_playlists", { mount, edit }));
}

const usbLibrarySummarySchema = z.object({ tracks: int, playlists: int });

const usbFormatsSchema = z.object({
	/** `export.pdb`, read by the CDJ-3000 and older players. */
	deviceLibrary: usbLibrarySummarySchema.nullable(),
	/** `exportLibrary.db`, read by the CDJ-3000X, Opus Quad, XDJ-AZ and Omnis Duo. */
	oneLibrary: usbLibrarySummarySchema.nullable(),
	/** Serato's `database V2` and crates (counted as playlists). */
	serato: usbLibrarySummarySchema.nullable(),
	/** VirtualDJ's `database.xml` and lists (counted as playlists). */
	virtualDj: usbLibrarySummarySchema.nullable(),
	/** The `GEMINI` library Gemini MDJ players read. */
	gemini: usbLibrarySummarySchema.nullable(),
	/** The playlists as folders of songs; a song counts once for each folder it is in. */
	playlistFolders: usbLibrarySummarySchema.nullable(),
	deviceLibraryError: z.string().nullable(),
	oneLibraryError: z.string().nullable(),
	seratoError: z.string().nullable(),
	virtualDjError: z.string().nullable(),
	geminiError: z.string().nullable(),
});

export type UsbFormats = z.infer<typeof usbFormatsSchema>;
export type UsbLibrarySummary = z.infer<typeof usbLibrarySummarySchema>;

/** Which rekordbox library formats a drive holds, with their sizes. */
export async function usbFormats(mount: string): Promise<UsbFormats> {
	return usbFormatsSchema.parse(await invoke("usb_formats", { mount }));
}

const usbExportProgressSchema = z.object({
	phase: z.enum(["downloading", "copying", "analyzing", "writing", "folders", "libraries"]),
	done: int,
	total: int,
	current: z.string(),
});

export type UsbExportProgress = z.infer<typeof usbExportProgressSchema>;

/** The Gemini library (`GEMINI/`) an export wrote beside the rekordbox ones. */
const geminiSummarySchema = z.object({
	tracks: int,
	playlists: int,
	/** Playlists past the 100 a player lists, which were not written. */
	playlistsLeftOut: int,
	waveforms: int,
	covers: int,
	/** Songs in the playlists a player will not load (not MP3 or WAV). */
	unplayable: int,
	/** Playlist entries left out because their path is longer than a player reads. */
	longPaths: int,
	backup: z.string().nullable(),
});

export type GeminiSummary = z.infer<typeof geminiSummarySchema>;

/** What the playlist folders (`Playlists/`) hold after an export. */
const playlistFoldersSummarySchema = z.object({
	/** Songs in the folders, counting each folder a song is in. */
	songs: int,
	/** Of those, the copies of songs that are in more than one playlist. */
	copies: int,
	bytesCopied: int,
	/** Songs this export moved into, between or out of the folders. */
	moved: int,
	/** Places left empty because the path would be longer than a player reads. */
	tooLong: int,
	/** Places left empty because a file dubpl8 did not put there is in the way. */
	inTheWay: int,
});

export type PlaylistFoldersSummary = z.infer<typeof playlistFoldersSummarySchema>;

const usbExportReportSchema = z.object({
	copied: int,
	alreadyThere: int,
	bytesCopied: int,
	/** Songs given a beat grid and waveform. */
	analyzed: int,
	/** Songs already on the drive whose edited beat grid was written again. */
	regridded: int,
	playlists: int,
	/** Playlists and folders taken off the drive because they were not exported. */
	playlistsRemoved: int,
	/** Songs deleted because no playlist on the drive held them any more. */
	songsDeleted: int,
	bytesFreed: int,
	libraryTracks: int,
	/** Folder on the drive with copies of both previous databases. */
	backup: z.string().nullable(),
	/** Whether rekordbox's libraries were written. */
	rekordbox: z.boolean(),
	/** Whether the Device Library (`export.pdb`) was written. */
	deviceLibrary: z.boolean(),
	/** Whether the OneLibrary (`exportLibrary.db`) was written. */
	oneLibrary: z.boolean(),
	/** Why it was not; the drive's old OneLibrary was then removed. */
	oneLibraryError: z.string().nullable(),
	/** Serato crates written; null when the export was not asked to write them. */
	seratoCrates: int.nullable(),
	/** Serato crates taken off the drive with their playlists. */
	seratoCratesRemoved: int,
	/** Why the Serato crates could not be written; the rekordbox libraries were. */
	seratoError: z.string().nullable(),
	/** VirtualDJ lists written; null when the export was not asked to write them. */
	virtualDjLists: int.nullable(),
	/** VirtualDJ lists taken off the drive with their playlists. */
	virtualDjListsRemoved: int,
	/** Why the VirtualDJ library could not be written; the rekordbox libraries were. */
	virtualDjError: z.string().nullable(),
	/** The Gemini library; null when the export was not asked to write it. */
	gemini: geminiSummarySchema.nullable(),
	/** Why it could not be written; the rekordbox libraries were. */
	geminiError: z.string().nullable(),
	/** The playlist folders; null when the export was not asked for them. */
	playlistFolders: playlistFoldersSummarySchema.nullable(),
	/** Why they could not be finished; the rekordbox libraries were written. */
	playlistFoldersError: z.string().nullable(),
	failed: z.array(fileFailureSchema),
});

export type UsbExportReport = z.infer<typeof usbExportReportSchema>;

/**
 * Copies playlists and their songs onto a drive and rewrites its rekordbox library. Each tag in
 * `tagNames` becomes a top-level playlist of the songs tagged with it or anything below it.
 */
/** What was last exported to a drive; null before its first export. */
export async function usbExportSelection(driveId: string): Promise<ExportSelection | null> {
	return exportSelectionSchema.nullable().parse(await invoke("usb_export_selection", { driveId }));
}

export async function exportToUsb(
	mount: string,
	selection: ExportSelection,
	tagOrder: TagOrder,
): Promise<UsbExportReport> {
	return usbExportReportSchema.parse(await invoke("export_to_usb", { mount, selection, tagOrder }));
}

const songRefSchema = z.object({
	title: z.string(),
	artist: z.string(),
	album: z.string(),
	bpm: z.number().nullable(),
	key: z.string().nullable(),
	durationSecs: int.nullable(),
	/** The library song, when there is one (for its artwork). */
	trackId: int.nullable(),
	/** The file on the drive, for a song only the drive has. */
	file: z.string().nullable(),
});

export type SongRef = z.infer<typeof songRefSchema>;

/** Where an exported playlist comes from, or a playlist only the drive has. */
const exportOriginSchema = z.discriminatedUnion("kind", [
	z.object({ kind: z.literal("playlist"), id: int }),
	z.object({ kind: z.literal("tag"), name: z.string() }),
	z.object({ kind: z.literal("smart"), id: int }),
	z.object({ kind: z.literal("computed"), key: computedKeySchema }),
	/** `folders` hold it on the drive, the outermost first. */
	z.object({ kind: z.literal("drive"), id: int, folders: z.array(z.string()) }),
]);

export type ExportOrigin = z.infer<typeof exportOriginSchema>;
/** What an export can take: everything but a playlist only the drive has. */
export type LibraryOrigin = Exclude<ExportOrigin, { kind: "drive" }>;

/** A song of a playlist on the drive: copied onto it, there but new to the playlist, or kept. */
const playlistSongSchema = songRefSchema.extend({ fate: z.enum(["copied", "added", "kept"]) });

export type PlaylistSong = z.infer<typeof playlistSongSchema>;

const playlistChangeSchema = z.object({
	origin: exportOriginSchema,
	/** The name it has on the drive. */
	name: z.string(),
	/**
	 * `moved`: the drive has it outside its folders, from before there were any, and it goes into
	 * them with the same songs. `overwritten`: chosen, and another chosen one with its name is
	 * written in its place. `kept` and `removed` are the drive's own.
	 */
	change: z.enum(["added", "updated", "moved", "unchanged", "overwritten", "kept", "removed"]),
	/** Every song in it afterwards, in order (before, for a removed one). */
	songs: z.array(playlistSongSchema),
	takenOut: z.array(songRefSchema),
	bytes: int,
	/** The part of `bytes` that is copied. */
	copyBytes: int,
});

export type PlaylistChange = z.infer<typeof playlistChangeSchema>;

const usbDiffSchema = z.object({
	/** The chosen ones, then the drive's own. */
	playlists: z.array(playlistChangeSchema),
	/** Playlist folders that go with the playlists in them. */
	foldersRemoved: int,
	copySongs: int,
	copyBytes: int,
	/** What the second copies of songs in several playlist folders take. */
	folderCopyBytes: int,
	/** Songs deleted from the drive. */
	delete: z.array(songRefSchema),
	deleteBytes: int,
	/** The free space the export asks for before it starts. */
	neededBytes: int,
	/** What is on the drive and goes because its format is switched off. */
	formatRemovals: z.object({
		deviceLibrary: z.boolean(),
		oneLibrary: z.boolean(),
		playlistFolders: z.boolean(),
	}),
	/** The drive has a library, and a copy of it is kept. */
	backsUp: z.boolean(),
	/** Chosen songs Gemini's players cannot load, while that format is on. */
	geminiUnplayable: int,
});

/** What an export would change on a drive, worked out without writing. */
export type UsbDiff = z.infer<typeof usbDiffSchema>;

export async function usbExportPreview(
	mount: string,
	selection: ExportSelection,
	tagOrder: TagOrder,
): Promise<UsbDiff> {
	return usbDiffSchema.parse(await invoke("usb_export_preview", { mount, selection, tagOrder }));
}

const wordTagSchema = z.object({
	id: z.number().int(),
	/** Its full path. */
	path: z.string(),
	/** The exported lists whose names show it, in the order they are exported. */
	usedBy: z.array(exportOriginSchema),
});

/** A tag exported in words though emoji are on in exported names: it has no icon. */
export type WordTag = z.infer<typeof wordTagSchema>;

/** The tags the choice's exported names show in words though emoji are on; none while they are off. */
export async function exportWordTags(
	selection: ExportSelection,
	tagOrder: TagOrder,
): Promise<WordTag[]> {
	return z.array(wordTagSchema).parse(await invoke("export_word_tags", { selection, tagOrder }));
}

const exportListSchema = z.object({
	origin: exportOriginSchema,
	/** The folders it is exported in, outermost first; only smart playlists are in any. */
	folders: z.array(z.string()),
	/** The name it is exported under there. */
	name: z.string(),
	songs: int,
	bytes: int,
});

export type ExportList = z.infer<typeof exportListSchema>;

/**
 * Every playlist, tag and smart playlist with songs, as an export would take it and in the order it
 * writes them; the tags of `tagOnly` without their subtags' songs.
 */
export async function exportLists(
	tagOnly: readonly string[],
	tagOrder: TagOrder,
): Promise<ExportList[]> {
	return z.array(exportListSchema).parse(await invoke("export_lists", { tagOnly, tagOrder }));
}

/** The songs of one of them, in order. */
export async function exportListSongs(
	origin: LibraryOrigin,
	tagOnly: readonly string[],
): Promise<SongRef[]> {
	return z.array(songRefSchema).parse(await invoke("export_list_songs", { origin, tagOnly }));
}

export function onUsbExportProgress(handler: (p: UsbExportProgress) => void): Promise<() => void> {
	return listen("usb-export-progress", (e) => {
		const parsed = usbExportProgressSchema.safeParse(e.payload);
		if (parsed.success) {
			handler(parsed.data);
		}
	});
}

// ---- beat grid and waveform ------------------------------------------------------------

const trackAnalysisSchema = z.object({
	gridBpm: z.number().nullable(),
	/** Seconds. */
	firstBeat: z.number(),
	/** Position in the bar of the first beat (0 = downbeat). */
	barOffset: int,
	duration: z.number(),
	/** Columns per second of `detail`. */
	rate: z.number(),
	/** Each column: whiteness (0–7) << 5 | height (0–31), as on a CDJ. */
	detail: z.array(int),
});

export type TrackAnalysis = z.infer<typeof trackAnalysisSchema>;

/** Saves an edited beat grid; the track's BPM follows it. Returns the analysis as kept now. */
export async function setBeatGrid(
	trackId: number,
	grid: { bpm: number | null; firstBeat: number; barOffset: number },
): Promise<TrackAnalysis | null> {
	return trackAnalysisSchema.nullable().parse(
		await invoke("set_beat_grid", {
			trackId,
			gridBpm: grid.bpm,
			firstBeat: grid.firstBeat,
			barOffset: grid.barOffset,
		}),
	);
}

const cueSchema = z.object({
	/** 0–7 for hot cues A–H, null for a memory cue. */
	slot: int.nullable(),
	start: z.number(),
	name: z.string(),
	color: z.string(),
	/** The memory cue the song starts from (rekordbox's main cue on load). */
	main: z.boolean(),
});

/** Cues set in dubpl8 for a song; they go into the rekordbox file and onto USB drives. */
export async function trackCues(trackId: number): Promise<Cue[]> {
	return z.array(cueSchema).parse(await invoke("track_cues", { trackId }));
}

/** Changes a song's cues and returns all of them. */
export async function editTrackCues(trackId: number, edits: readonly CueEdit[]): Promise<Cue[]> {
	return z.array(cueSchema).parse(await invoke("edit_track_cues", { trackId, edits }));
}

const differingCuesSchema = z.object({
	audioFp: z.string(),
	/** A song of the library with that audio. */
	trackId: int,
	/** The cues this device had before it shared them. */
	own: z.array(cueSchema),
	/** The shared library's cues, which this device uses. */
	used: z.array(cueSchema),
});
/** A song with two sets of cues, waiting for the user to pick one. */
export type DifferingCues = z.infer<typeof differingCuesSchema>;

export async function listDifferingCues(): Promise<DifferingCues[]> {
	return z.array(differingCuesSchema).parse(await invoke("list_differing_cues"));
}

/** Uses one set for each of the songs, on every device. */
export async function chooseCues(audioFps: readonly string[], keep: "own" | "used"): Promise<void> {
	await invoke("choose_cues", { audioFps, keep });
}

/** Takes `chooseCues` back: the songs use `used` again and are offered `own`. */
export async function unchooseCues(songs: readonly DifferingCues[]): Promise<void> {
	await invoke("unchoose_cues", {
		songs: songs.map(({ audioFp, own, used }) => ({ audioFp, own, used })),
	});
}

/** The kept beat grid and waveform of a track; null until it has been analysed. */
export async function trackAnalysis(trackId: number): Promise<TrackAnalysis | null> {
	return trackAnalysisSchema.nullable().parse(await invoke("track_analysis", { trackId }));
}

// ---- performance mode ------------------------------------------------------------

/** One of the two players (`perform::control::Deck`). */
export const DECKS = ["one", "two"] as const;
export const deckIdSchema = z.enum(DECKS);
export type DeckId = z.infer<typeof deckIdSchema>;

/**
 * Where a knob, fader or slider stands (`perform::control::Position`): 0 at its left or bottom
 * end, 1 at its right or top. Made with `toControlPosition` or read from the engine.
 */
export const controlPositionSchema = z.number().min(0).max(1).brand<"ControlPosition">();
export type ControlPosition = z.infer<typeof controlPositionSchema>;

/** Seconds into a song. */
export type SongSeconds = number;
/** A length or a distance counted in beats of the song's grid; a part of a beat for short loops. */
export type Beats = number;

/** A value outside 0 to 1 becomes the nearer end; one that is no number becomes 0, as in Rust. */
export function toControlPosition(value: number): ControlPosition {
	return (Number.isNaN(value) ? 0 : Math.min(1, Math.max(0, value))) as ControlPosition;
}

/** Where a centred control rests (an equaliser band, the filter, the tempo slider). */
export const CENTRE = toControlPosition(0.5);
/** A fader all the way up. */
export const TOP = toControlPosition(1);

/** One of a deck's eight performance pads, counted from 0. */
export const PADS = [0, 1, 2, 3, 4, 5, 6, 7] as const;
export const padSchema = z.literal(PADS);
export type Pad = z.infer<typeof padSchema>;

const bandSchema = z.enum(["low", "mid", "high"]);
export type Band = z.infer<typeof bandSchema>;
/** The two halves of pressing a button. */
const buttonHalfSchema = z.enum(["pressed", "released"]);
export type ButtonHalf = z.infer<typeof buttonHalfSchema>;
/** The top of a jog wheel moves the song like a record, the side nudges it. */
const jogSurfaceSchema = z.enum(["top", "side"]);
export const EFFECT_CHANNELS = ["one", "two", "master"] as const;
const effectChannelSchema = z.enum(EFFECT_CHANNELS);
export type EffectChannel = z.infer<typeof effectChannelSchema>;

const onDeck = { deck: deckIdSchema };
const deckAt = { deck: deckIdSchema, position: controlPositionSchema };

/**
 * One thing done to the decks or the mixer (`perform::control::Control`), the same from the page
 * and from a controller. Checked here for what the harness's made-up controller sends.
 */
export const controlSchema = z.discriminatedUnion("kind", [
	z.object({ kind: z.literal("play"), ...onDeck }),
	z.object({ kind: z.literal("cue"), ...onDeck, button: buttonHalfSchema }),
	z.object({ kind: z.literal("tempo"), ...deckAt }),
	z.object({ kind: z.literal("trim"), ...deckAt }),
	z.object({ kind: z.literal("equaliser"), ...deckAt, band: bandSchema }),
	z.object({ kind: z.literal("channelFader"), ...deckAt }),
	z.object({ kind: z.literal("crossfader"), position: controlPositionSchema }),
	z.object({ kind: z.literal("filter"), ...deckAt }),
	z.object({ kind: z.literal("headphoneCue"), ...onDeck }),
	z.object({ kind: z.literal("jogTouch"), ...onDeck, button: buttonHalfSchema }),
	z.object({ kind: z.literal("jogTurn"), ...onDeck, surface: jogSurfaceSchema, ticks: int }),
	z.object({ kind: z.literal("seek"), ...onDeck, position: z.number().nonnegative() }),
	z.object({ kind: z.literal("hotCue"), ...onDeck, pad: padSchema, button: buttonHalfSchema }),
	z.object({ kind: z.literal("clearHotCue"), ...onDeck, pad: padSchema }),
	z.object({ kind: z.literal("loopIn"), ...onDeck }),
	z.object({ kind: z.literal("loopOut"), ...onDeck }),
	z.object({ kind: z.literal("loopToggle"), ...onDeck }),
	z.object({ kind: z.literal("beatLoop"), ...onDeck, beats: z.number().positive() }),
	z.object({ kind: z.literal("loopHalve"), ...onDeck }),
	z.object({ kind: z.literal("loopDouble"), ...onDeck }),
	z.object({ kind: z.literal("beatJump"), ...onDeck, beats: z.number() }),
	z.object({ kind: z.literal("sync"), ...onDeck }),
	z.object({ kind: z.literal("keyLock"), ...onDeck }),
	z.object({ kind: z.literal("effectToggle") }),
	z.object({ kind: z.literal("effectDepth"), position: controlPositionSchema }),
	z.object({ kind: z.literal("effectBeats"), steps: int }),
	z.object({ kind: z.literal("effectChannel"), channel: effectChannelSchema }),
]);
export type Control = z.infer<typeof controlSchema>;

/** What the browse knob and the LOAD buttons did (`perform::control::Browse`). */
export const browseSchema = z.discriminatedUnion("kind", [
	/** Down the list when positive; `fast` with SHIFT held, a screenful a step. */
	z.object({ kind: z.literal("turn"), steps: int, fast: z.boolean() }),
	/** Between the lists and the songs of the open one. */
	z.object({ kind: z.literal("press") }),
	z.object({ kind: z.literal("load"), ...onDeck }),
]);
export type Browse = z.infer<typeof browseSchema>;

/** The loudest sample of the last moment: 1 is as loud as a file can be, more is clipping. */
const levelSchema = z.number().nonnegative();

const loopRegionSchema = z.object({
	start: z.number().nonnegative(),
	end: z.number().nonnegative(),
	/** The song goes round it now; a loop that was left is kept to go back into. */
	active: z.boolean(),
});
export type LoopRegion = z.infer<typeof loopRegionSchema>;

/** How a deck and its channel stand (`perform::state::DeckSnapshot`). */
export const deckSnapshotSchema = z.object({
	loaded: z.boolean(),
	playing: z.boolean(),
	position: z.number().nonnegative(),
	length: z.number().nonnegative(),
	cuePoint: z.number().nonnegative(),
	/** The speed the tempo slider and SYNC ask for, 1 the song's own. */
	speed: z.number().nonnegative(),
	/** How fast the song moves right now, 1 its own speed: 0 stopped, below 0 backwards by hand. */
	moving: z.number(),
	/** A hand on the jog wheel moves the song, or it is still coming back from one. */
	scratching: z.boolean(),
	tempo: controlPositionSchema,
	/** The song's tempo at that speed; null for a song without a beat grid. */
	bpm: z.number().positive().nullable(),
	hotCues: z.array(z.number().nonnegative().nullable()).length(PADS.length),
	loopRegion: loopRegionSchema.nullable(),
	sync: z.boolean(),
	keyLock: z.boolean(),
	headphoneCue: z.boolean(),
	/** The channel's level before its fader. */
	level: levelSchema,
	trim: controlPositionSchema,
	fader: controlPositionSchema,
	filter: controlPositionSchema,
	equaliser: z.object({
		low: controlPositionSchema,
		mid: controlPositionSchema,
		high: controlPositionSchema,
	}),
});
export type DeckSnapshot = z.infer<typeof deckSnapshotSchema>;

/** How the decks, the mixer and the hardware stand, about thirty times a second. */
export const performStateSchema = z.object({
	decks: z.tuple([deckSnapshotSchema, deckSnapshotSchema]),
	/** 0 is deck one alone, 1 deck two alone. */
	crossfader: controlPositionSchema,
	/** The master's left and right level. */
	masterLevel: z.tuple([levelSchema, levelSchema]),
	effect: z.object({
		on: z.boolean(),
		depth: controlPositionSchema,
		/** The echo's length: ⅛, ¼, ½, 1, 2 or 4 beats. */
		beats: z.number().positive(),
		channel: effectChannelSchema,
	}),
	/** The song on each deck, by track id. */
	tracks: z.tuple([int.nullable(), int.nullable()]),
	/** The controller's name, or null when none is plugged in. */
	controller: z.string().nullable(),
	/** The sound card the decks play on; null when there is none. */
	output: z
		.object({
			name: z.string(),
			headphones: z.boolean(),
			/** The output the DJ chose when it is not plugged in, so the decks play on this one. */
			unplugged: z.string().nullable(),
		})
		.nullable(),
	/** How many times the library took hot cues set on a deck; the decks read their cues again. */
	hotCuesKept: int.nonnegative(),
	/** Why the library last refused hot cues set on a deck, until it takes some. */
	hotCuesNotKept: z.string().nullable(),
});
export type PerformState = z.infer<typeof performStateSchema>;

/**
 * Where the DJ asked the decks to play (`perform::session::OutputChoice`): the controller's sound
 * card when it is plugged in, else the computer's; or one output by name.
 */
export const outputChoiceSchema = z.discriminatedUnion("kind", [
	z.object({ kind: z.literal("automatic") }),
	z.object({ kind: z.literal("named"), name: z.string().min(1) }),
]);
export type OutputChoice = z.infer<typeof outputChoiceSchema>;
export const AUTOMATIC_OUTPUT: OutputChoice = { kind: "automatic" };

/** A sound output plugged in now (`perform::session::OutputDevice`). */
export const outputDeviceSchema = z.object({
	name: z.string(),
	/** The one the computer plays its own sound on. */
	systemDefault: z.boolean(),
	/** Whether it has outputs 3 and 4 for the headphones. */
	headphones: z.boolean(),
});
export type OutputDevice = z.infer<typeof outputDeviceSchema>;

/** Starts the decks on the output `output` comes to (moves them there, if they run), and says how they stand. */
export async function performStart(output: OutputChoice): Promise<PerformState> {
	return performStateSchema.parse(await invoke("perform_start", { output }));
}

/** The sound outputs plugged in now. */
export async function performOutputs(): Promise<OutputDevice[]> {
	return z.array(outputDeviceSchema).parse(await invoke("perform_outputs"));
}

/**
 * Moves the decks, as they stand, to the output `output` comes to; fails with the reason when it
 * would not open, the computer's own playing then.
 */
export async function performSetOutput(output: OutputChoice): Promise<PerformState> {
	return performStateSchema.parse(await invoke("perform_set_output", { output }));
}

export async function performStop(): Promise<void> {
	await invoke("perform_stop");
}

export async function performControl(control: Control): Promise<void> {
	await invoke("perform_control", { control });
}

/** Puts a song on a deck, once it is decoded; fails with a sentence a person can act on. */
export async function performLoad(deck: DeckId, trackId: number): Promise<void> {
	await invoke("perform_load", { deck, trackId });
}

export function onPerformState(handler: (state: PerformState) => void): Promise<() => void> {
	return listen("perform-state", (e) => {
		const parsed = performStateSchema.safeParse(e.payload);
		if (parsed.success) {
			handler(parsed.data);
		}
	});
}

export function onPerformBrowse(handler: (browse: Browse) => void): Promise<() => void> {
	return listen("perform-browse", (e) => {
		const parsed = browseSchema.safeParse(e.payload);
		if (parsed.success) {
			handler(parsed.data);
		}
	});
}

/**
 * Tells the tutorial's made-up library that `chapter` starts, which may bring it further than the
 * steps do. Only the sandbox's backend has this command.
 */
export async function startTutorialChapter(chapter: ChapterId): Promise<void> {
	await invoke("tutorial_start_chapter", { chapter });
}
