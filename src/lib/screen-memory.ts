import { createContext, type SetStateAction, useCallback, useContext, useState } from "react";
import type { ScreenId } from "#/lib/phone-stacks.ts";

/** What one screen keeps while it is not drawn, by name: its search, its sort. */
export type ScreenNotes = Map<string, unknown>;

/** Part of a screen that keeps its own: the page itself, or details over it by their key. */
export type ScreenPart = string;
export const PAGE_PART: ScreenPart = "page";

/**
 * What every screen on a stack keeps of how it was left, beyond its scroll. Leaving a tab takes its
 * screen off the page, so what a screen only held in its components would be gone on return.
 */
export class ScreenMemory {
	readonly #screens = new Map<ScreenId, Map<ScreenPart, ScreenNotes>>();

	notesOf(screen: ScreenId, part: ScreenPart): ScreenNotes {
		const parts = this.#screens.get(screen) ?? new Map<ScreenPart, ScreenNotes>();
		this.#screens.set(screen, parts);
		const notes = parts.get(part) ?? new Map<string, unknown>();
		parts.set(part, notes);
		return notes;
	}

	/** Forgets what has left its stack: opened again it is a new screen. */
	keepOnly(alive: ReadonlyMap<ScreenId, ReadonlySet<ScreenPart>>) {
		for (const [screen, parts] of this.#screens) {
			const left = alive.get(screen);
			if (!left) {
				this.#screens.delete(screen);
				continue;
			}
			for (const part of parts.keys()) {
				if (!left.has(part)) {
					parts.delete(part);
				}
			}
		}
	}
}

/** Finds the notes of the screen being drawn; null where screens are not kept on a stack. */
export const ScreenNotesContext = createContext<(() => ScreenNotes) | null>(null);

/**
 * `useState` for what someone set on a screen (a search, a sort), found again when they come back
 * to it on a phone. Elsewhere it is `useState`.
 */
export function useScreenState<T>(name: string, initial: T) {
	const findNotes = useContext(ScreenNotesContext);
	const [notes] = useState(() => findNotes?.() ?? null);
	const [value, setValue] = useState<T>(() =>
		// Only this hook writes a note, under the same name and type.
		notes?.has(name) ? (notes.get(name) as T) : initial,
	);
	const set = useCallback(
		(next: SetStateAction<T>) =>
			setValue((before) => {
				const after = typeof next === "function" ? (next as (was: T) => T)(before) : next;
				notes?.set(name, after);
				return after;
			}),
		[notes, name],
	);
	return [value, set] as const;
}
