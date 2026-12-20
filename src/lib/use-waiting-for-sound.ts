import { useEffect, useState } from "react";
import { usePlayer, usePlayerTime } from "#/context/player-context.ts";

/** How long a playing song's position may stand still before it counts as waiting for its sound. */
const STILL_MS = 700;

/**
 * Whether the song is meant to play but is not heard yet: it is still being fetched, or it ran
 * out of what had come down. Told by its position standing still, which every engine reports.
 */
export function useWaitingForSound(): boolean {
	const { playing, error, duration, current } = usePlayer();
	const time = usePlayerTime();
	const expected = playing && error === null && !(duration > 0 && time >= duration - 1);
	const [waiting, setWaiting] = useState(false);
	// biome-ignore lint/correctness/useExhaustiveDependencies: another position or song starts the wait again
	useEffect(() => {
		setWaiting(false);
		if (!expected) {
			return;
		}
		const timer = setTimeout(() => setWaiting(true), STILL_MS);
		return () => clearTimeout(timer);
	}, [expected, time, current?.id]);
	return waiting;
}
