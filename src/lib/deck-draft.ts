/**
 * The beat grid and cues being edited on the deck, with their undo steps, next to what is saved.
 * The saved song can change while it is open (a sync brings in another device's pad): what this
 * editor has not touched follows it, so neither the next save nor Undo puts it back.
 */
import { type Grid, sameGrid } from "#/lib/beat-grid.ts";
import { type Cue, changedFields, sameCues, withFields } from "#/lib/cues.ts";
import { type EditHistory, replacePresent, startHistory } from "#/lib/edit-history.ts";

/** What the deck edits, undone and redone as one. */
export interface Draft {
	grid: Grid;
	cues: readonly Cue[];
}

export const sameDraft = (a: Draft, b: Draft) =>
	sameGrid(a.grid, b.grid) && sameCues(a.cues, b.cues);

export interface Deck {
	history: EditHistory<Draft>;
	/** What is saved, as far as `history` has taken it in. */
	saved: Draft;
	/** What the song had when the deck opened it, for Revert. */
	opened: Draft;
}

export const openDeck = (saved: Draft): Deck => ({
	history: startHistory(saved),
	saved,
	opened: saved,
});

/** `steps` without any that equal the one before them. */
function distinct(steps: readonly Draft[]): Draft[] {
	return steps.filter((step, i) => {
		const before = steps[i - 1];
		return before === undefined || !sameDraft(before, step);
	});
}

/**
 * The song was changed elsewhere and is now `theirs`. The grid and each cue that changed, and that
 * has no unsaved edit here, become theirs in the draft and in every step of undo and redo.
 */
export function takeIn(deck: Deck, theirs: Draft): Deck {
	const { saved, history } = deck;
	if (sameDraft(saved, theirs)) {
		return deck;
	}
	const unsaved = changedFields(saved.cues, history.present.cues);
	const fields = changedFields(saved.cues, theirs.cues).filter((f) => !unsaved.includes(f));
	const gridIsTheirs =
		!sameGrid(saved.grid, theirs.grid) && sameGrid(saved.grid, history.present.grid);
	const merge = (draft: Draft): Draft => ({
		grid: gridIsTheirs ? theirs.grid : draft.grid,
		cues: fields.length > 0 ? withFields(draft.cues, theirs.cues, fields) : draft.cues,
	});
	const present = merge(history.present);
	const past = distinct([...history.past.map(merge), present]).slice(0, -1);
	const [, ...future] = distinct([present, ...history.future.map(merge)]);
	return {
		history: { ...history, past, present, future },
		saved: theirs,
		opened: merge(deck.opened),
	};
}

/**
 * `sent` was saved. `kept` is its grid as the app keeps it (described from its first beat), when
 * the grid was saved; the draft takes that description on unless the grid was edited since.
 */
export function markSaved(deck: Deck, sent: Draft, kept: Grid | null): Deck {
	const { history } = deck;
	const adopt = kept !== null && history.present.grid === sent.grid;
	return {
		...deck,
		history: adopt ? replacePresent(history, { ...history.present, grid: kept }) : history,
		saved: { grid: kept ?? deck.saved.grid, cues: sent.cues },
	};
}
