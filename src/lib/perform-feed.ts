import {
	createContext,
	useCallback,
	useContext,
	useEffect,
	useRef,
	useSyncExternalStore,
} from "react";
import type { PerformState } from "#/lib/api.ts";
import type { DeckSample } from "#/lib/perform.ts";

/**
 * The engine's reports, about thirty a second, held outside React. A control draws again only
 * when the part of the report it shows changes; meters and playheads read it on each frame
 * without drawing the page again.
 */
export interface PerformFeed {
	/** The last report, and when it arrived (`performance.now()`); null before the first. */
	latest: () => { state: PerformState; at: number } | null;
	push: (state: PerformState, at: number) => void;
	subscribe: (listener: () => void) => () => void;
}

export function createPerformFeed(): PerformFeed {
	let latest: { state: PerformState; at: number } | null = null;
	const listeners = new Set<() => void>();
	return {
		latest: () => latest,
		push: (state, at) => {
			latest = { state, at };
			for (const listener of listeners) {
				listener();
			}
		},
		subscribe: (listener) => {
			listeners.add(listener);
			return () => listeners.delete(listener);
		},
	};
}

export const PerformFeedContext = createContext<PerformFeed | null>(null);

export function usePerformFeed(): PerformFeed {
	const feed = useContext(PerformFeedContext);
	if (feed === null) {
		throw new Error("usePerformFeed must be used inside the performance page");
	}
	return feed;
}

/** Two arrays with the same items in the same order. */
export function sameItems<T>(a: readonly T[], b: readonly T[]): boolean {
	return a.length === b.length && a.every((item, index) => Object.is(item, b[index]));
}

/**
 * The part of the latest report `select` picks, drawn again only when it changes by `equal`.
 * `fallback` stands in before the first report.
 */
export function usePerformValue<T>(
	select: (state: PerformState) => T,
	fallback: NoInfer<T>,
	equal: (a: T, b: T) => boolean = Object.is,
): T {
	const feed = usePerformFeed();
	const kept = useRef<{ value: T } | null>(null);
	const latest = useRef({ select, fallback, equal });
	latest.current = { select, fallback, equal };
	const read = useCallback(() => {
		const report = feed.latest();
		const { select: pick, fallback: before, equal: same } = latest.current;
		const value = report === null ? before : pick(report.state);
		if (kept.current !== null && same(kept.current.value, value)) {
			return kept.current.value;
		}
		kept.current = { value };
		return value;
	}, [feed]);
	return useSyncExternalStore(feed.subscribe, read, read);
}

/** The latest report of one deck, for what reads it each frame: its playhead and clock. */
export function useDeckSample(index: 0 | 1): () => DeckSample | null {
	const feed = usePerformFeed();
	return useCallback(() => {
		const report = feed.latest();
		const deck = report?.state.decks[index];
		return report && deck ? { deck, at: report.at } : null;
	}, [feed, index]);
}

/** Runs `apply` with every report as it arrives, outside React: for meters and lights. */
export function usePerformReports(apply: (state: PerformState) => void) {
	const feed = usePerformFeed();
	const latest = useRef(apply);
	latest.current = apply;
	useEffect(() => {
		const run = () => {
			const report = feed.latest();
			if (report) {
				latest.current(report.state);
			}
		};
		run();
		return feed.subscribe(run);
	}, [feed]);
}
