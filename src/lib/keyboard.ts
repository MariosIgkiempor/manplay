import type { ControlRole } from "#/lib/key-routing.ts";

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

/**
 * Whether a key press here is typing: the target takes text, so it keeps its keys. The one test
 * for it in the app.
 */
export function isTyping(target: EventTarget | null): boolean {
	return (
		target instanceof HTMLElement &&
		entersText({
			tagName: target.tagName,
			type: target instanceof HTMLInputElement ? target.type : undefined,
			isContentEditable: target.isContentEditable,
		})
	);
}

/** Roles that elements have without saying so, for the controls whose keys matter here. */
const IMPLIED_ROLES: Readonly<Record<string, string>> = {
	BUTTON: "button",
	SUMMARY: "button",
	A: "link",
};

const INPUT_ROLES: Readonly<Record<string, string>> = {
	range: "slider",
	checkbox: "checkbox",
	radio: "radio",
	button: "button",
	submit: "button",
	reset: "button",
};

/** The focused element's role, as written or as its tag implies; for `usesKeyItself`. */
export function roleOf(target: EventTarget | null): ControlRole {
	if (!(target instanceof Element)) {
		return null;
	}
	const written = target.getAttribute("role");
	if (written) {
		return written;
	}
	if (target instanceof HTMLInputElement) {
		return INPUT_ROLES[target.type] ?? null;
	}
	if (target.tagName === "A" && !target.hasAttribute("href")) {
		return null;
	}
	return IMPLIED_ROLES[target.tagName] ?? null;
}
