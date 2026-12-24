/** When to do again something that costs a lot, while the news that asks for it keeps coming. */
export interface Pace {
	/** Whether it is time again at `nowMs`; saying so starts the wait for the next time. */
	isDue: (nowMs: number) => boolean;
	/** The next news is the first of a new run. */
	restart: () => void;
}

/**
 * At most once every `everyMs`, the first time that long after the first news. Nothing comes after
 * the last news, so whatever ends the run has to do it once more.
 */
export function createPace(everyMs: number): Pace {
	let last: number | null = null;
	return {
		isDue: (nowMs) => {
			last ??= nowMs;
			if (nowMs - last < everyMs) {
				return false;
			}
			last = nowMs;
			return true;
		},
		restart: () => {
			last = null;
		},
	};
}
