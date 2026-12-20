import { usePlayer } from "#/context/player-context.ts";
import { useUndo } from "#/context/undo-context.ts";
import type { Track } from "#/lib/api.ts";
import { usePhoneLayout } from "#/lib/use-phone-layout.ts";

/** Play next and Add to queue. A phone says so, as its queue is out of sight in the full player. */
export function useQueueing() {
	const { current, playNext, addToQueue } = usePlayer();
	const { note } = useUndo();
	const phone = usePhoneLayout();
	const say = (text: string) => {
		// With nothing loaded they play at once, which shows by itself.
		if (phone && current !== null) {
			note(text);
		}
	};
	return {
		playNext: (songs: readonly Track[]) => {
			playNext(songs);
			say(songs.length === 1 ? "Plays next" : `${songs.length.toLocaleString()} songs play next`);
		},
		addToQueue: (songs: readonly Track[]) => {
			addToQueue(songs);
			say(
				songs.length === 1
					? "Added to queue"
					: `${songs.length.toLocaleString()} songs added to queue`,
			);
		},
	};
}
