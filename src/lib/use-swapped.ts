import { useState } from "react";

/**
 * The class for a keyed box whose content was swapped for another view of the same thing: it
 * fades in then, and not when the page first draws. `<div key={view} className={useSwapped(view)}>`.
 */
export function useSwapped(view: string): "fold-in" | undefined {
	const [first] = useState(view);
	const [swapped, setSwapped] = useState(false);
	if (!swapped && view !== first) {
		setSwapped(true);
	}
	return swapped ? "fold-in" : undefined;
}
