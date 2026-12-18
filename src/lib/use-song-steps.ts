import { useMemo } from "react";
import { useDetail } from "#/context/detail-context.ts";
import { usePlayer } from "#/context/player-context.ts";
import type { Track } from "#/lib/api.ts";
import { useTracks } from "#/lib/queries.ts";

/** A song's details stepping through the songs of its list (a song view's `list`). */
export interface SongSteps {
	/** Where the song is in its list, from 0; -1 when it is not in one. */
	at: number;
	/** How many songs the list has. */
	count: number;
	prev: Track | undefined;
	next: Track | undefined;
	/**
	 * Shows the song `step` away in the list, when there is one. The song being left saves first.
	 * When the player was playing it, it moves on with the details.
	 */
	go: (step: -1 | 1) => void;
}

/** Steps for the details of `trackId` (none for null) through `list`. */
export function useSongSteps(
	trackId: number | null,
	list: readonly number[] | undefined,
): SongSteps {
	const detail = useDetail();
	const player = usePlayer();
	const tracks = useTracks().data;
	const byId = useMemo(() => new Map((tracks ?? []).map((t) => [t.id, t])), [tracks]);
	const ids = list ?? [];
	const at = trackId === null ? -1 : ids.indexOf(trackId);
	const go = (step: -1 | 1) => {
		const next = ids[at + step];
		if (at < 0 || next === undefined) {
			return;
		}
		if (player.current?.id === trackId && player.playing) {
			const queue = ids.flatMap((id) => byId.get(id) ?? []);
			const index = queue.findIndex((t) => t.id === next);
			if (index >= 0) {
				player.play(queue, index);
			}
		}
		detail.replace({ kind: "song", trackId: next, list });
	};
	return {
		at,
		count: ids.length,
		prev: at < 0 ? undefined : byId.get(ids[at - 1] ?? -1),
		next: at < 0 ? undefined : byId.get(ids[at + 1] ?? -1),
		go,
	};
}
