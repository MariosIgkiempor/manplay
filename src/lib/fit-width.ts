type Pixels = number;

/** A name in a pane's row: how much of it shows, and how wide the whole of it is. */
export interface NameWidth {
	shown: Pixels;
	whole: Pixels;
}

/** The widths a pane can have. */
export interface WidthRange {
	min: Pixels;
	max: Pixels;
}

/** Widths are read in whole pixels: this much more, and a name a fraction wider shows whole too. */
const ROUNDING: Pixels = 1;

/**
 * The narrowest width a pane can have with no name in it cut off, or its widest when even that
 * cuts one. `names` are as they show at `range.min`: there a row has nothing to spare, so each
 * pixel the pane grows by goes to a name that is cut off.
 */
export function fitWidth(names: readonly NameWidth[], range: WidthRange): Pixels {
	const most = Math.max(0, ...names.map(({ shown, whole }) => whole - shown));
	return most === 0 ? range.min : Math.min(range.max, range.min + most + ROUNDING);
}

/** Where a double-click on a pane's edge takes it: to its fit, and from there to its first width. */
export function fitOrInitial(current: Pixels, fit: Pixels, initial: Pixels): Pixels {
	return current === fit ? initial : fit;
}

/** How every name in `pane` that can be cut off shows while the pane is `width` wide. */
export function namesAt(pane: HTMLElement, width: Pixels): NameWidth[] {
	const before = pane.style.width;
	pane.style.width = `${width}px`;
	const names = [...pane.querySelectorAll(".truncate")].map((name) => ({
		shown: name.clientWidth,
		whole: name.scrollWidth,
	}));
	pane.style.width = before;
	return names;
}
