import type { LibraryFacts } from "#/lib/tutorial.ts";

/** A device with nothing in its library, for tests to build on. */
export const EMPTY_LIBRARY_FACTS: LibraryFacts = {
	libraryFolderChosen: false,
	songs: 0,
	analysedSongs: 0,
	songsWithEditedGrid: 0,
	songsWithCues: 0,
	songsWithoutAlbum: 0,
	keptSongs: 0,
	songTags: 0,
	duplicateCopies: 0,
	tags: 0,
	tagsWithSongs: 0,
	tagsWithIcon: 0,
	playlists: 0,
	playlistsWithSongs: 0,
	smartPlaylists: 0,
	smartPlaylistsWithRules: 0,
	smartPlaylistsFromTemplate: 0,
	groupByFolders: 0,
	finishedSyncRuns: 0,
	inRemoteLibrary: false,
	usbDrives: 0,
	usbDrivesExported: 0,
};
