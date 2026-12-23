/**
 * How a long list folds: the first few show, and each press of its "Show more" shows the next
 * page, or with no page all the rest at once.
 */
export interface FoldPlan {
	/** Shown before anything is pressed. */
	first: number;
	/** Shown by each press; all the rest when left out. */
	page?: number | undefined;
}

export interface Folded {
	/** How many of the items show. */
	shown: number;
	/** How many stay folded away. */
	hidden: number;
	/** How many the next press shows. */
	next: number;
}

export function folded(total: number, { first, page }: FoldPlan, presses: number): Folded {
	const opened = page === undefined ? (presses > 0 ? total : first) : first + presses * page;
	// "Show 1 more" would take the room of the one it hides.
	const shown = total - opened <= 1 ? total : opened;
	const hidden = total - shown;
	return { shown, hidden, next: page === undefined ? hidden : Math.min(page, hidden) };
}
