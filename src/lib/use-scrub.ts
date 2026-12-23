import { useCallback, useEffect, useRef } from "react";

/** What a hand on a waveform does to its song. */
export interface SongHand {
	/** The hand comes on with the song shown at `from`: it stops moving by itself. */
	hold: (from: number) => void;
	/** Puts the song somewhere, held or not. */
	moveTo: (seconds: number) => void;
	/** The hand comes off: a playing song goes on. */
	letGo: () => void;
}

/** One drag of a song at a time, let go of even when the waveform goes away under the hand. */
export function useScrub(hand: SongHand | undefined) {
	const latest = useRef(hand);
	latest.current = hand;
	const held = useRef(false);
	const scrubTo = useCallback((seconds: number, from: number) => {
		if (!held.current) {
			held.current = true;
			latest.current?.hold(from);
		}
		latest.current?.moveTo(seconds);
	}, []);
	const letGo = useCallback(() => {
		if (held.current) {
			held.current = false;
			latest.current?.letGo();
		}
	}, []);
	useEffect(() => letGo, [letGo]);
	return { scrubTo, letGo };
}
