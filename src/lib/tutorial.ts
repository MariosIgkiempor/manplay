import { useSyncExternalStore } from "react";
import { z } from "zod";

/**
 * The Getting started tutorial: the path from music scattered across a computer to a library
 * ready for the booth, as chapters in order. It runs on a made-up library (`tutorial-sandbox.ts`,
 * steps in `tutorial-script.ts`). Which chapters are done, and whether it was hidden, is kept on
 * this device only (localStorage), like the sidebar's order.
 */

export const CHAPTER_IDS = [
	"home",
	"import",
	"cleanUp",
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

export const CHAPTERS: readonly Chapter[] = [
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
	listeners.add(listener);
	return () => listeners.delete(listener);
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

/** Finished chapters the index has not shown ticked yet, in chapter order. */
export function newlyDone(progress: TutorialProgress): ChapterId[] {
	return CHAPTER_IDS.filter((id) => progress.done.includes(id) && !progress.seen.includes(id));
}

/** Forgets which chapters are done, so every chapter starts unfinished again. */
export function resetTutorialProgress() {
	save({ ...read(), done: [], seen: [] });
}
