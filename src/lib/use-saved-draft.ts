import { useState } from "react";

/** What is saved, as last seen, and the copy being edited. */
export interface SavedDraft<T> {
	saved: T;
	draft: T;
}

/** `state` once `saved` is what is saved: a draft with no edits of its own becomes it. */
export function followSaved<T>(
	state: SavedDraft<T>,
	saved: T,
	equal: (a: T, b: T) => boolean,
): SavedDraft<T> {
	if (equal(state.saved, saved)) {
		return state;
	}
	return { saved, draft: equal(state.draft, state.saved) ? saved : state.draft };
}

/**
 * A draft of something saved, for an editor that stays open: it takes in what is saved elsewhere
 * (a tag renamed, another device's edit). An editor that kept its old copy would save it over the
 * new one.
 */
export function useSavedDraft<T>(
	saved: T,
	equal: (a: T, b: T) => boolean,
): [draft: T, setDraft: (draft: T) => void] {
	const [state, setState] = useState({ saved, draft: saved });
	const now = followSaved(state, saved, equal);
	if (now !== state) {
		setState(now);
	}
	return [now.draft, (draft) => setState((last) => ({ ...last, draft }))];
}
