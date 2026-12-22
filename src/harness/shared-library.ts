import type { RemovedSong, Track } from "#/lib/api.ts";
import type { FakeBackend, FakeDevice } from "./fake-backend.ts";

/**
 * One made-up library for the two devices on the website's page. The computer's frame owns the
 * fake backend, since it is the one the tutorial starts again; the phone's frame asks it, and
 * answers only for itself (`ANSWERED_BY_THE_PHONE`).
 */

type CommandArguments = Record<string, unknown>;

/** What a frame hears of the library the other one shares it with. */
export interface LibraryNews {
	/** The backend sent an event. */
	event: (name: string, payload: unknown) => void;
	/** The other device changed something in the library. */
	changed: () => void;
}

/** The computer's library, as its frame lends it to the phone's. */
export interface SharedLibrary {
	answer: (command: string, args: CommandArguments) => Promise<unknown>;
	/** From here on the phone hears what goes on in the library, until this frame goes. */
	tell: (phone: LibraryNews) => void;
	/** The songs behind file addresses, which the phone makes itself: a frame's do not outlive it. */
	songs: SongLookup;
}

export type SongLookup = Pick<FakeBackend, "coverOf" | "trackById" | "trackByPath">;

/**
 * The commands about the phone itself, answered in its own frame: what it can do, how its app
 * looks, its player, which songs it keeps, the drive it picked, and its place in the Remote
 * Library, which it is in while the computer beside it has yet to start one. Every other command
 * is about the library.
 */
export const ANSWERED_BY_THE_PHONE: ReadonlySet<string> = new Set([
	"device",
	"get_device_name",
	"set_device_name",
	"newer_library",
	"clipboard_read_text",
	"plugin:app|version",
	"plugin:updater|check",
	"plugin:process|restart",

	"phone_page_shown",
	"phone_haptic",
	"phone_set_theme",
	"phone_open_url",
	"phone_pick_picture",
	"get_library_view",
	"set_library_view",
	"get_panel_tabs",
	"set_panel_tabs",
	"get_ui_setting",
	"set_ui_setting",
	"get_tag_clipboard",
	"set_tag_clipboard",

	"player_state",
	"player_session",
	"player_play",
	"player_set_queue",
	"player_next",
	"player_previous",
	"player_resume",
	"player_pause",
	"player_seek",
	"player_set_repeat",
	"player_set_source",
	"playback_needs_decoding",
	"local_audio_base",
	"stream_prefetch",

	"get_library_root",
	"library_status",
	"list_missing",
	"rescan_library",
	"reset_library",
	"keep_songs",
	"stream_only",
	"set_playlist_kept",
	"streamed_songs",
	"remove_unavailable_streamed_songs",
	"stream_cache_usage",
	"set_stream_cache_limit",
	"empty_stream_cache",
	"new_shared_songs",
	"set_new_shared_songs",

	"usb_drives",
	"phone_pick_drive",
	"phone_forget_drive",

	"unsent_changes",
	"libsync_home",
	"libsync_status",
	"libsync_sync_now",
	"libsync_run",
	"libsync_set_auto",
	"libsync_decide_deletes",
	"libsync_inspect",
	"libsync_inspect_folder",
	"libsync_join",
	"libsync_join_folder",
	"libsync_leave",
	"libsync_rename",
	"list_sync_targets",
	"list_file_removals",
	"keep_file_removals",
	"apply_file_removals",
	"backup_views",
]);

/** The computer's songs as the phone has them: streamed, but for the ones it keeps. */
const onPhone = (songs: unknown, phone: SongLookup): Track[] =>
	(songs as Track[]).map((song) => ({
		...song,
		fileState: "streamed",
		kept: phone.trackById(song.id)?.kept ?? false,
	}));

/** Who deleted a song: what was done here on the computer was done elsewhere, seen from the phone. */
const deletedElsewhere = (songs: unknown): RemovedSong[] =>
	(songs as RemovedSong[]).map((song) => ({ ...song, here: !song.here }));

/** The answers that say where something is or was done, which differs from device to device. */
const SEEN_FROM_THE_PHONE: Readonly<
	Record<string, (answer: unknown, phone: SongLookup) => unknown>
> = {
	list_tracks: onPhone,
	playlist_tracks: onPhone,
	list_removed_songs: deletedElsewhere,
};

export const seenFromThePhone = (command: string, answer: unknown, phone: SongLookup): unknown =>
	SEEN_FROM_THE_PHONE[command]?.(answer, phone) ?? answer;

type Milliseconds = number;

/** How often the phone looks whether the computer's frame has its library ready. */
const LOOK_MS: Milliseconds = 100;

const GONE = Symbol("the computer's frame started again");

/** A library being asked, and what settles once its frame has gone. */
interface Held {
	library: SharedLibrary;
	gone: Promise<typeof GONE>;
	letGo: () => void;
}

function hold(library: SharedLibrary): Held {
	let letGo: Held["letGo"] = () => undefined;
	const gone = new Promise<typeof GONE>((resolve) => {
		letGo = () => resolve(GONE);
	});
	return { library, gone, letGo };
}

export interface LibraryLink {
	/** Asks the computer; while its frame starts, the question waits and is asked of the next one. */
	answer: SharedLibrary["answer"];
	songs: () => SongLookup | null;
}

/** What this frame's app is told of the library it shows: see `LibraryNews` and `linkLibrary`. */
export type OwnNews = "changed" | "restarted";
const listeners = new Set<(news: OwnNews) => void>();

export function onLibraryNews(listener: (news: OwnNews) => void): () => void {
	listeners.add(listener);
	return () => void listeners.delete(listener);
}

export function tellApp(news: OwnNews) {
	for (const listener of listeners) {
		listener(news);
	}
}

/** Tells each device what the other one did to `backend`'s library. */
export function createNewsDesk(backend: Pick<FakeBackend, "fingerprint">) {
	let phone: LibraryNews | null = null;
	let known: string | null = null;
	/** Whether a command changes the library is seen from the library, not kept in a list. */
	const changedBy = (device: FakeDevice) => {
		if (phone === null) {
			return;
		}
		const now = backend.fingerprint();
		if (now === known) {
			return;
		}
		known = now;
		if (device === "computer") {
			phone.changed();
		} else {
			tellApp("changed");
		}
	};
	return {
		changedBy,
		tell: (news: LibraryNews) => {
			phone = news;
			known = backend.fingerprint();
		},
		/** The backend sent an event, perhaps for a change that no command is answered with. */
		sent: (event: string, payload: unknown) => {
			phone?.event(event, payload);
			if (event !== STATE_SENT_ALL_THE_TIME) {
				changedBy("computer");
			}
		},
	};
}

/** The decks' state, thirty times a second: no change to the library comes with it. */
const STATE_SENT_ALL_THE_TIME = "perform-state";

/** An error of the other frame's as one of this frame's, so `instanceof Error` holds here. */
const ownError = (error: unknown) => new Error(String(error).replace(/^Error: /, ""));

/**
 * The phone's way to the computer's library. `find` looks for it at that moment: starting or
 * leaving a tutorial chapter loads the computer's frame again, which takes its library away and
 * brings another, and `restarted` is called once that one is there.
 */
export function linkLibrary(
	find: () => SharedLibrary | null,
	news: LibraryNews & { restarted: () => void },
): LibraryLink {
	let held: Held | null = null;
	let before: SharedLibrary | null = null;
	const waiting = new Set<(now: Held) => void>();

	const take = (library: SharedLibrary) => {
		const now = hold(library);
		held = now;
		for (const wake of waiting) {
			wake(now);
		}
		waiting.clear();
		if (library === before) {
			return;
		}
		library.tell({ event: news.event, changed: news.changed });
		if (before !== null) {
			news.restarted();
		}
		before = library;
	};
	const look = () => {
		const library = find();
		if (library === (held?.library ?? null)) {
			return;
		}
		held?.letGo();
		held = null;
		if (library !== null) {
			take(library);
		}
	};
	setInterval(look, LOOK_MS);

	const present = (): Promise<Held> => {
		look();
		return held === null ? new Promise((resolve) => waiting.add(resolve)) : Promise.resolve(held);
	};
	const answer: SharedLibrary["answer"] = async (command, args) => {
		const { library, gone } = await present();
		const answered = await Promise.race([library.answer(command, args), gone]).catch((error) => {
			throw ownError(error);
		});
		// What it gave belongs to the other frame, down to its arrays: a copy is this frame's own.
		return answered === GONE ? answer(command, args) : structuredClone(answered);
	};
	return { answer, songs: () => held?.library.songs ?? null };
}
