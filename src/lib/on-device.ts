import type { Device, Track } from "#/lib/api.ts";

/**
 * Whether a song plays from a file on this device. Where songs have files (`folder`), every song
 * whose file is here; where all of them stream (`streamed`), the ones kept here.
 */
export function isOnDevice(track: Track, songs: Device["songs"]): boolean {
	return songs === "streamed" ? track.kept : track.fileState === "here";
}

/**
 * The songs on this device and the room their files take. A kept file is the Remote Library's
 * file byte for byte, so each song's `size` is its size here too.
 */
export function onDevice(
	tracks: readonly Track[],
	songs: Device["songs"],
): { ids: ReadonlySet<number>; bytes: number } {
	const ids = new Set<number>();
	let bytes = 0;
	for (const t of tracks) {
		if (isOnDevice(t, songs)) {
			ids.add(t.id);
			bytes += t.size;
		}
	}
	return { ids, bytes };
}
