import { type KeyboardEvent, useId, useState } from "react";

/** Names an option in its list, the same as the list is filtered. */
export type OptionKey = string;

/** One row of a list that opens under a field being typed in. */
export interface Option {
	key: OptionKey;
	/** False for a row that only gives the ones under it their place. */
	pickable: boolean;
}

/** What a field over a list does with a key: move through the rows, pick one, or close. */
export type PickerKey = { kind: "step"; by: -1 | 1 } | { kind: "pick" } | { kind: "escape" } | null;

/** The arrows step, and Ctrl+J/K or Ctrl+N/P as in Vim; Enter picks; Escape clears or closes. */
export function pickerKey(e: { key: string; code: string; ctrlKey: boolean }): PickerKey {
	if (e.key === "ArrowDown" || (e.ctrlKey && (e.code === "KeyJ" || e.code === "KeyN"))) {
		return { kind: "step", by: 1 };
	}
	if (e.key === "ArrowUp" || (e.ctrlKey && (e.code === "KeyK" || e.code === "KeyP"))) {
		return { kind: "step", by: -1 };
	}
	if (e.key === "Enter") {
		return { kind: "pick" };
	}
	return e.key === "Escape" ? { kind: "escape" } : null;
}

/** The next option from `at` that can be picked, `by` one down or up, round the ends. */
export function stepOption(options: readonly Option[], at: number, by: -1 | 1): number {
	const count = options.length;
	for (let step = 1; step <= count; step += 1) {
		const next = (at + by * step + count * step) % count;
		if (options[next]?.pickable) {
			return next;
		}
	}
	return at;
}

/** Where the cursor was put, and whether the list scrolls to it: not to a row the pointer is on. */
interface Held {
	key: OptionKey | null;
	scrolls: boolean;
}

export interface OptionCursor<Item extends Option> {
	options: readonly Item[];
	/** The option Enter picks, by its place in `options`; -1 when there is none. */
	at: number;
	listId: string;
	/** Changes with every move, the ones that stay on the same row too. */
	held: Held;
	idOf: (index: number) => string;
	pick: (option: Item) => void;
	/** The pointer is on an option. */
	hover: (option: Item) => void;
	/** Back to the closest match, as something else is typed. */
	restart: () => void;
	/** Moves or picks with a key pressed in the field; false for a key that does neither. */
	takeKey: (event: KeyboardEvent) => boolean;
	/** What the field says of its list to a screen reader, whether it is `open` or not. */
	fieldProps: (open: boolean) => {
		role: "combobox";
		"aria-expanded": boolean;
		"aria-controls": string;
		"aria-autocomplete": "list";
		"aria-activedescendant": string | undefined;
		autoComplete: "off";
		spellCheck: false;
	};
}

/**
 * The cursor of a list of options under a field that keeps the focus. It starts on `start`, and
 * stays with an option it was moved to for as long as that is listed.
 */
export function useOptionCursor<Item extends Option>({
	options,
	start,
	onPick,
}: {
	options: readonly Item[];
	start: number;
	onPick: (option: Item) => void;
}): OptionCursor<Item> {
	const listId = useId();
	const [held, setHeld] = useState<Held>({ key: null, scrolls: true });
	const heldAt = options.findIndex((option) => option.pickable && option.key === held.key);
	const at = heldAt >= 0 ? heldAt : start;
	const idOf = (index: number) => `${listId}-${index}`;
	const pick = (option: Item) => {
		if (option.pickable) {
			onPick(option);
			setHeld({ key: option.key, scrolls: true });
		}
	};
	return {
		options,
		at,
		listId,
		held,
		idOf,
		pick,
		hover: (option) => option.pickable && setHeld({ key: option.key, scrolls: false }),
		restart: () => setHeld({ key: null, scrolls: true }),
		takeKey: (event) => {
			const key = pickerKey(event);
			if (key === null || key.kind === "escape") {
				return false;
			}
			event.preventDefault();
			if (key.kind === "step") {
				const next = options[stepOption(options, at, key.by)];
				setHeld({ key: next?.key ?? null, scrolls: true });
			} else {
				const chosen = options[at];
				if (chosen) {
					pick(chosen);
				}
			}
			return true;
		},
		fieldProps: (open) => ({
			role: "combobox",
			"aria-expanded": open,
			"aria-controls": listId,
			"aria-autocomplete": "list",
			"aria-activedescendant": open && at >= 0 ? idOf(at) : undefined,
			autoComplete: "off",
			spellCheck: false,
		}),
	};
}

/**
 * Closes the list under `field` once the press that took its focus has done what it does. The list
 * a finger opens pushes down what is under it: closed at once, it would take the button being
 * pressed from under the finger, and the press would do nothing.
 */
export function closeAfterPress(field: HTMLElement, close: () => void) {
	setTimeout(() => {
		if (document.activeElement !== field) {
			close();
		}
	});
}
