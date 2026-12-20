import type { UsbDiff } from "./api.ts";

/** For tests: what an export that changes nothing answers, with what a case is about put in. */
export const usbDiff = (changed: Partial<UsbDiff> = {}): UsbDiff => ({
	playlists: [],
	foldersRemoved: 0,
	copySongs: 0,
	copyBytes: 0,
	folderCopyBytes: 0,
	delete: [],
	deleteBytes: 0,
	neededBytes: 0,
	formatRemovals: { deviceLibrary: false, oneLibrary: false, playlistFolders: false },
	backsUp: false,
	geminiUnplayable: 0,
	...changed,
});
