import type { PlayerApi } from "#/context/player-context.ts";
import type { Track } from "#/lib/api.ts";

/**
 * Whether what the player has on is `songs`: the playing song is one of them, and so is everything
 * it plays with, in whatever order.
 */
export function isPlayedFrom(
	{ current, queue }: Pick<PlayerApi, "current" | "queue">,
	songs: readonly Pick<Track, "id">[],
): boolean {
	const ids = new Set(songs.map((song) => song.id));
	if (current === null || !ids.has(current.id)) {
		return false;
	}
	// A song alone plays from any list.
	return songs.length === 1 || queue.every((song) => ids.has(song.id));
}
