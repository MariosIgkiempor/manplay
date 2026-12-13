/** Inputs that are pressed or dragged, not typed in: a focused one leaves the app its keys. */
const UNTYPED_INPUTS: ReadonlySet<string> = new Set([
	"range",
	"checkbox",
	"radio",
	"button",
	"submit",
	"reset",
	"color",
	"file",
	"image",
]);

/** What `entersText` needs to know of the focused element. */
export interface FocusedElement {
	tagName: string;
	/** An input's `type`, lowercased by the browser. */
	type?: string | undefined;
	isContentEditable: boolean;
}

/**
 * Whether the focused element takes typed text. A slider or checkbox does not, so scrubbing the
 * player's waveform (a hidden range input) leaves the shortcuts working.
 */
export function entersText(element: FocusedElement): boolean {
	if (element.isContentEditable || ["TEXTAREA", "SELECT"].includes(element.tagName)) {
		return true;
	}
	return element.tagName === "INPUT" && !UNTYPED_INPUTS.has(element.type ?? "text");
}

/** An open dialog keeps the keys; the tutorial's card does not, since it only points the way. */
const DIALOG_WITH_KEYS = "[role=dialog]:not([data-tutorial-overlay] [role=dialog])";

/** A key press while typing (fields keep their own keys) or with a dialog open. */
export function typingKey(e: KeyboardEvent): boolean {
	const typing =
		e.target instanceof HTMLElement &&
		entersText({
			tagName: e.target.tagName,
			type: e.target instanceof HTMLInputElement ? e.target.type : undefined,
			isContentEditable: e.target.isContentEditable,
		});
	return typing || document.querySelector(DIALOG_WITH_KEYS) !== null;
}

/** A key press meant for something else: typing, a shortcut with ⌘ or Ctrl, or an open dialog. */
export function busyKey(e: KeyboardEvent): boolean {
	return typingKey(e) || e.metaKey || e.ctrlKey;
}

/**
 * Focused things that move with the keys themselves: the file browser, song lists, the tag panel,
 * menus, pickers and resize handles. While one has focus the app-wide keys leave it its keys.
 */
const OWNS_KEYS = [
	"[data-file-pane]",
	"[data-detail-panel]",
	"[role=listbox]",
	"[role=option]",
	"[role=tree]",
	"[role=treeitem]",
	"[role=grid]",
	"[role=menu]",
	"[role=menuitem]",
	"[role=combobox]",
	"[role=separator]",
	"[role=slider]",
].join(", ");

/**
 * A song list that runs its own keys (`list` shortcuts) and leaves every other key to the app, so
 * app keys like E or A still work while moving through it with J and K.
 */
export const KEY_LIST_ATTRIBUTE = "data-key-list";
const KEY_LIST = `[${KEY_LIST_ATTRIBUTE}]`;

/**
 * Whether an app-wide shortcut should leave this key press alone: typing, a dialog, something
 * already handled it, or the focused element moves with the keys. Space and Enter also stay with
 * a focused button or link, which they press. (Which modifiers make a shortcut is the binding's
 * business, see `shortcuts.ts`.)
 */
export function keyTakenElsewhere(e: KeyboardEvent): boolean {
	if (e.defaultPrevented || typingKey(e)) {
		return true;
	}
	const target = e.target instanceof Element ? e.target : null;
	if (!target) {
		return false;
	}
	if ((e.key === " " || e.key === "Enter") && target.closest("button, a[href]") !== null) {
		return true;
	}
	const owner = target.closest(OWNS_KEYS);
	// A key list has run its own keys already (and marked them handled); the rest are the app's.
	return owner !== null && owner.closest(KEY_LIST) === null;
}
