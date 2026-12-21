import type { Track } from "#/lib/api.ts";

/**
 * What the song types of the app have in common, by the names they already use: a library
 * `Track`, a drive's `UsbTrack`, an export's `SongRef`, a removal, a song in the edit log. Only
 * the title is always there; each type brings what it knows.
 */
interface SongFields {
	title: string | null;
	artist?: string | null;
	album?: string;
	bpm?: number | null;
	/** BPM × 100, as a rekordbox drive stores it; 0 when unknown. */
	tempo?: number;
	/** In rekordbox spelling ("Am", "F#"); null or empty when unknown. */
	key?: string | null;
	durationMs?: number | null;
	durationSecs?: number | null;
	/** Full tag paths. */
	tags?: readonly string[];
	/** On how many places that hold songs its file is. */
	syncedCount?: number;
	/** Where its file is or was; the file's name stands in for a missing title. */
	path?: string;
	/** The file on a drive, for a song only the drive has. */
	file?: string | null;
	/** Kept on a device where songs stream. */
	kept?: boolean;
}

/** A song as the library lists it: its `id` is the library's. */
type LibrarySong = SongFields & Pick<Track, "id" | "fileState">;

/** A song seen anywhere else: `trackId` when the library has it too (a drive's `id` is not). */
type OtherSong = SongFields & { trackId?: number | null; fileState?: undefined };

/** Any song the app shows: pass it as it comes, no conversion. */
export type SongLike = LibrarySong | OtherSong;

/** One song read the one way every part shows it. */
export interface SongFacts {
	title: string;
	artist: string;
	album: string;
	/** The library song: its cover and its card. Null for a song the library does not have. */
	trackId: number | null;
	bpm: number | null;
	key: string | null;
	seconds: number | null;
	tags: readonly string[];
	syncedCount: number | null;
	/** A drive's file, for its cover when the library has no song for it. */
	file: string | null;
	/** Where a library song's file is; null for any other song. */
	fileState: Track["fileState"] | null;
	kept: boolean;
}

function fileName(path: string | undefined): string {
	return path?.split("/").pop() ?? "";
}

function bpmOf(song: SongLike): number | null {
	if (song.bpm !== undefined && song.bpm !== null) {
		return song.bpm;
	}
	return song.tempo ? song.tempo / 100 : null;
}

function secondsOf(song: SongLike): number | null {
	if (song.durationMs !== undefined && song.durationMs !== null) {
		return song.durationMs / 1000;
	}
	return song.durationSecs ?? null;
}

export function songFacts(song: SongLike): SongFacts {
	return {
		title: song.title || fileName(song.path) || "Untitled",
		artist: song.artist ?? "",
		album: song.album ?? "",
		trackId: song.fileState === undefined ? (song.trackId ?? null) : song.id,
		bpm: bpmOf(song),
		key: song.key || null,
		seconds: secondsOf(song),
		tags: song.tags ?? [],
		syncedCount: song.syncedCount ?? null,
		file: song.file ?? null,
		fileState: song.fileState ?? null,
		kept: song.kept ?? false,
	};
}
