import { type DropMark, useDropZone } from "#/lib/drag-drop.ts";
import { popLanded } from "#/lib/drop-motion.ts";
import { useQueueing } from "#/lib/use-queueing.ts";

/** Where in the play queue dropped songs go: right after the playing song, or at its end. */
export type QueuePlace = "next" | "end";

const VERBS: Record<QueuePlace, string> = { next: "Play next", end: "Add to queue" };

/**
 * A ref making its element take songs dropped on it (a selection, an album) into the play queue
 * at `place`, lit as `mark` says while they are over it.
 */
export function useQueueDrop(place: QueuePlace, mark: DropMark) {
	const queueing = useQueueing();
	return useDropZone({
		aim: (payload) =>
			payload.type === "songs"
				? { side: "into", mark, verdict: { accepts: true, verb: VERBS[place] } }
				: null,
		drop: (payload, _side, element) => {
			if (payload.type === "songs") {
				queueing[place === "next" ? "playNext" : "addToQueue"](payload.tracks);
				popLanded(element);
			}
			return "zone";
		},
	});
}
