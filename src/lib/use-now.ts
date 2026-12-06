import { useEffect, useState } from "react";
import type { EpochMs } from "#/lib/jobs.ts";

/** The time now, read again every `everyMs` while `ticking`, for clocks and countdowns. */
export function useNow(everyMs: number, ticking: boolean): EpochMs {
	const [now, setNow] = useState(() => Date.now());
	useEffect(() => {
		if (!ticking) {
			return;
		}
		setNow(Date.now());
		const timer = window.setInterval(() => setNow(Date.now()), everyMs);
		return () => window.clearInterval(timer);
	}, [everyMs, ticking]);
	return now;
}
