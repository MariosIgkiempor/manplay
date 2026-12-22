import { useSyncExternalStore } from "react";
import { z } from "zod";

/**
 * The Getting started tutorial: on a computer, the path from music scattered across it to a
 * library ready for the booth; on an iPhone, what a phone does with that library. Each has its own
 * chapters (`tutorials.ts` puts them together with their steps), and they run on a made-up library
 * (`tutorial-sandbox.ts`). Which chapters are done, and whether it was hidden, is kept on this
 * device only (localStorage), like the sidebar's order.
 */

/**
 * Every chapter there is, in the order they are done on whichever device has them. One id is one
 * subject: a chapter both devices have is the same work, done the way each does it.
 */
export const CHAPTER_IDS = [
	"home",
	"import",
	"cleanUp",
	"listen",
	"organise",
	"group",
	"quickTag",
	"analyse",
	"grid",
	"perform",
	"backUp",
	"share",
	"export",
] as const;

export type ChapterId = (typeof CHAPTER_IDS)[number];

export interface Chapter {
	id: ChapterId;
	title: string;
	/** What the chapter's features are for, in one line. */
	purpose: string;
}

export const COMPUTER_CHAPTERS: readonly Chapter[] = [
	{ id: "home", title: "Pick a home", purpose: "One folder dubpl8 owns and keeps tidy." },
	{
		id: "import",
		title: "Bring it in",
		purpose: "Music from Downloads, zips opened, songs you have marked.",
	},
	{
		id: "cleanUp",
		title: "Clean it up",
		purpose: "Tags looked up online, covers, duplicates sent to the Trash.",
	},
	{
		id: "organise",
		title: "Organise",
		purpose: "Tags, playlists, and rules that fill themselves.",
	},
	{
		id: "group",
		title: "Tidy the sidebar",
		purpose: "Tags and smart playlists you can find at a glance.",
	},
	{
		id: "quickTag",
		title: "Tag fast",
		purpose: "Songs without tags found, painted with a tag, and tagged by ear with one key.",
	},
	{
		id: "analyse",
		title: "Analyze",
		purpose: "BPM, key, beat grid and waveform, on this computer.",
	},
	{ id: "grid", title: "Fix the grid", purpose: "Beat 1 on the kick, cues on the drop." },
	{
		id: "perform",
		title: "Mix it",
		purpose: "Two decks and a mixer on screen, with or without a DDJ-400.",
	},
	{ id: "backUp", title: "Back it up", purpose: "Your own server or R2. It copies on its own." },
	{
		id: "share",
		title: "Share it",
		purpose: "One library on every device. A song deleted by mistake comes back.",
	},
	{
		id: "export",
		title: "Take it to the gig",
		purpose: "USB for Pioneer, Serato, VirtualDJ, Gemini, or rekordbox.",
	},
];

export const PHONE_CHAPTERS: readonly Chapter[] = [
	{
		id: "listen",
		title: "Play it anywhere",
		purpose: "Your whole library, streamed. Keep songs here for when there is no signal.",
	},
	{ id: "organise", title: "Organise", purpose: "A tag and a playlist, from any song's menu." },
	{ id: "quickTag", title: "Tag fast", purpose: "Songs played one after another, tagged by ear." },
	{
		id: "share",
		title: "Share it",
		purpose: "One library on every device. A song deleted by mistake comes back.",
	},
	{
		id: "export",
		title: "Take it to the gig",
		purpose: "Playlists on a USB drive, with no computer.",
	},
];

type SongCount = number;
type ItemCount = number;
type RunCount = number;

/** What the library holds now, as far as the chapters need to know. */
export interface LibraryFacts {
	libraryFolderChosen: boolean;
	songs: SongCount;
	analysedSongs: SongCount;
	songsWithEditedGrid: SongCount;
	/** Songs with a hot cue, among those whose cues the app has read (the deck reads them). */
	songsWithCues: SongCount;
	songsWithoutAlbum: SongCount;
	/** Songs kept on this device to play without a connection, where songs are streamed. */
	keptSongs: SongCount;
	/** Tags on songs, counted once per song: goes up or down with every tag put on or taken off. */
	songTags: ItemCount;
	/** Files stored beyond the first of each group of the same song. */
	duplicateCopies: ItemCount;
	tags: ItemCount;
	tagsWithSongs: ItemCount;
	/** Tags with an emoji of their own. */
	tagsWithIcon: ItemCount;
	playlists: ItemCount;
	playlistsWithSongs: ItemCount;
	smartPlaylists: ItemCount;
	/** Smart playlists with at least one rule: a new one starts empty. */
	smartPlaylistsWithRules: ItemCount;
	/** Smart playlists named after one of the library's name templates. */
	smartPlaylistsFromTemplate: ItemCount;
	/** Folders that hold a playlist per tag, wherever they are. */
	groupByFolders: ItemCount;
	finishedSyncRuns: RunCount;
	/** Whether this device is in a Remote Library kept on a server or in a bucket. */
	inRemoteLibrary: boolean;
	/** Drives plugged in now. */
	usbDrives: ItemCount;
	/** Plugged-in drives something has been exported to. */
	usbDrivesExported: ItemCount;
}

/** Which build is running: the desktop app (or the agents' harness), or the website's demo. */
export type LaunchBuild = "app" | "demo";

/**
 * Whether the tutorial opens by itself: on a first launch, with nothing in the library yet. The
 * website's demo always opens on it, since a visitor comes to see the app taken from scattered
 * files to a gig.
 */
export function opensOnLaunch(
	facts: LibraryFacts,
	progress: TutorialProgress,
	build: LaunchBuild,
): boolean {
	return !progress.dismissed && (build === "demo" || facts.songs === 0);
}

/** What this device keeps of the tutorial. */
export interface TutorialProgress {
	dismissed: boolean;
	/** Chapters finished, in the order they were. */
	done: readonly ChapterId[];
	/** Finished chapters the index has already shown ticked, so only new ticks animate. */
	seen: readonly ChapterId[];
}

export const NO_PROGRESS: TutorialProgress = { dismissed: false, done: [], seen: [] };

const chapterIdSchema = z.enum(CHAPTER_IDS);

/** Unknown chapter names (from a later build) are dropped, not the whole record. */
const chapterListSchema = z
	.array(z.unknown())
	.default([])
	.transform((names) =>
		names.flatMap((name) => {
			const chapter = chapterIdSchema.safeParse(name);
			return chapter.success ? [chapter.data] : [];
		}),
	);

const storedProgressSchema = z.object({
	dismissed: z.boolean(),
	done: chapterListSchema,
	seen: chapterListSchema,
});

export const TUTORIAL_PROGRESS_KEY = "manplay.tutorial";

/** `raw` as stored progress; anything unreadable counts as nothing stored. */
export function parseTutorialProgress(raw: string | null): TutorialProgress {
	if (raw === null) {
		return NO_PROGRESS;
	}
	try {
		const parsed = storedProgressSchema.safeParse(JSON.parse(raw));
		if (!parsed.success) {
			return NO_PROGRESS;
		}
		return parsed.data;
	} catch {
		return NO_PROGRESS;
	}
}

let cache: TutorialProgress | null = null;
const listeners = new Set<() => void>();

function read(): TutorialProgress {
	if (cache === null) {
		try {
			cache = parseTutorialProgress(localStorage.getItem(TUTORIAL_PROGRESS_KEY));
		} catch {
			cache = NO_PROGRESS;
		}
	}
	return cache;
}

/** Another window of this app (the demo's other frame) finished a chapter or hid the tutorial. */
function heardFromAnotherWindow({ key }: StorageEvent) {
	if (key === null || key === TUTORIAL_PROGRESS_KEY) {
		cache = null;
		for (const listener of listeners) {
			listener();
		}
	}
}

function save(progress: TutorialProgress) {
	cache = progress;
	try {
		localStorage.setItem(TUTORIAL_PROGRESS_KEY, JSON.stringify(progress));
	} catch {
		// Progress is a convenience: it still holds until the app is next opened.
	}
	for (const listener of listeners) {
		listener();
	}
}

function subscribe(listener: () => void) {
	if (listeners.size === 0) {
		window.addEventListener("storage", heardFromAnotherWindow);
	}
	listeners.add(listener);
	return () => {
		listeners.delete(listener);
		if (listeners.size === 0) {
			window.removeEventListener("storage", heardFromAnotherWindow);
		}
	};
}

/** The progress kept now, outside React. */
export const readTutorialProgress = (): TutorialProgress => read();

export function useTutorialProgress(): TutorialProgress {
	return useSyncExternalStore(subscribe, read);
}

/** Hides the tutorial until it is opened again from Settings or the command palette. */
export function setTutorialDismissed(dismissed: boolean) {
	save({ ...read(), dismissed });
}

/** Adds `chapter` to the finished ones. */
export function markChapterDone(chapter: ChapterId) {
	const progress = read();
	if (!progress.done.includes(chapter)) {
		save({ ...progress, done: [...progress.done, chapter] });
	}
}

/** Notes that the index has shown every finished chapter ticked. */
export function markDoneChaptersSeen() {
	const progress = read();
	if (progress.seen.length !== progress.done.length) {
		save({ ...progress, seen: progress.done });
	}
}

/** Which of `chapters` are finished but not shown ticked by the index yet, in their order. */
export function newlyDone(progress: TutorialProgress, chapters: readonly Chapter[]): ChapterId[] {
	return chapters
		.map(({ id }) => id)
		.filter((id) => progress.done.includes(id) && !progress.seen.includes(id));
}

/** How many of `chapters` are finished: another device's chapters may be in the progress too. */
export const countDone = (progress: TutorialProgress, chapters: readonly Chapter[]): number =>
	chapters.filter(({ id }) => progress.done.includes(id)).length;

/** Forgets which chapters are done, so every chapter starts unfinished again. */
export function resetTutorialProgress() {
	save({ ...read(), done: [], seen: [] });
}
