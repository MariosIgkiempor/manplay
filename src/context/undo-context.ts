import { createContext, useCallback, useContext } from "react";
import { describeError } from "#/lib/errors.ts";
import { inPhoneLayout } from "#/lib/use-phone-layout.ts";

/** One undoable operation: what it was called, and how to reverse it. */
export interface UndoEntry {
	/** Read after "Undo" and "Undid": "edit to 3 songs". */
	label: string;
	run: () => Promise<void>;
}

export interface UndoApi {
	record: (entry: UndoEntry) => void;
	undo: () => Promise<void>;
	canUndo: boolean;
	/** Name of the operation Undo would reverse. */
	label: string | null;
	/** Counts operations recorded, so a new one can be shown arriving even under the same name. */
	recorded: number;
	/**
	 * Shows a short note above the status bar, where an undo says what it did. `undoable`: it is
	 * about what was just recorded, which a phone's Undo card already says. `failed`: in red, and for
	 * longer.
	 */
	note: (text: string, about?: { undoable?: boolean; failed?: boolean }) => void;
}

export const UndoContext = createContext<UndoApi | null>(null);

export function useUndo(): UndoApi {
	const api = useContext(UndoContext);
	if (api === null) {
		throw new Error("useUndo must be used inside UndoProvider");
	}
	return api;
}

/**
 * Says on a phone what could not be done and why, over whatever is on screen: the page's own error
 * line may be scrolled away, under a sheet, or on a page already left. A computer keeps that line.
 * `sayFailed("Could not rename it")` is an action's `onError`.
 */
export function useSayFailed(): (what: string) => (error: unknown) => void {
	const { note } = useUndo();
	return useCallback(
		(what) => (error) => {
			if (inPhoneLayout()) {
				note(`${what}: ${describeError(String(error)).title}`, { failed: true });
			}
		},
		[note],
	);
}
