import { type RefObject, useLayoutEffect, useRef } from "react";

/**
 * Scrolls a phone's page to its top as `showing` changes: views whose addresses differ only in
 * what they ask for, which the app's frame takes for one page.
 */
export function useStartAtTop(showing: string | undefined): RefObject<HTMLDivElement | null> {
	const top = useRef<HTMLDivElement>(null);
	// biome-ignore lint/correctness/useExhaustiveDependencies: each view starts at its top
	useLayoutEffect(() => {
		top.current?.closest("[data-phone-scroller]")?.scrollTo({ top: 0 });
	}, [showing]);
	return top;
}
