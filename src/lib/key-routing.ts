/**
 * Who gets a key press: the one rule every key in the app goes through (`keys.ts` runs it). In
 * order: an open question, menu or picker; a text field being typed in, which keeps every key but
 * the ⌘ keys that work anywhere; the player's keys, the same wherever the focus is; the active
 * pane; the page's song list, for its moves; the app. A focused control keeps only the keys it
 * uses itself, like Enter on a button.
 */

/**
 * The parts of the window that take turns at the keys: the page, the side panel (or a detail card
 * grown over the page), and the player with the grid editor. The one last pressed or focused is
 * the active one (`active-pane.ts`).
 */
export type Pane = "main" | "panel" | "player";

/**
 * Where something that takes keys stands in the order a key press is offered:
 * - `modal`: an open question, menu, popover or picker. The newest one hears every key, and
 *   nothing under it hears any.
 * - `overlay`: something over the page that answers a key or two (Escape closes a detail card),
 *   letting the rest go on. Not while typing.
 * - `player`: the player's keys and the grid editor's (`isPlayerKey`): before every pane and list,
 *   whichever is active, so a key means the same everywhere. Not while typing.
 * - `pane`: hears keys while its pane is active.
 * - `list`: a song list or grid with a cursor. Every list key while its pane is active; a list on
 *   the page also hears its moves (J, K) while another pane is active.
 * - `app`: keys that work everywhere, once no pane or list took them.
 * - `entry`: a list with no cursor yet. A move (J, K, G) puts the cursor in it, once nothing else
 *   wanted the key.
 */
export type Layer = "modal" | "overlay" | "player" | "pane" | "list" | "app" | "entry";

/**
 * What a scope may do with a key press it is offered: anything (`all`), only move a list's cursor
 * (`moves`), only the ⌘ keys that work while typing (`anywhere`), or only what a text field
 * leaves alone (`field`: Escape, say).
 */
export type Reach = "all" | "moves" | "anywhere" | "field";

/** A scope as the order sees it. */
export interface ScopeSlot {
	id: number;
	layer: Layer;
	/** The pane it is in; null for what belongs to none (the app, a question). */
	pane: Pane | null;
}

/** What is true where and when the key was pressed. */
export interface PressFacts {
	key: string;
	/** ⌘, Ctrl or ⌥ held. */
	chord: boolean;
	active: Pane;
	/** Typing in a field (`isTyping`); `field` says which pane it is in, and whether it is one line. */
	typing: boolean;
	field?: { pane: Pane | null; multiline: boolean } | undefined;
	/** The focused control uses this key itself: Enter on a button, an arrow in a slider. */
	native: boolean;
}

/** One scope's turn at the key. */
export interface Turn {
	id: number;
	reach: Reach;
}

/**
 * The scopes to offer a key to, in order, until one takes it; then, if none did, whether to leave
 * the side panel (focus back to the page's list). `why` says why the order is short, for the log.
 */
export interface KeyRoute {
	turns: Turn[];
	leave: "field" | "panel" | null;
	why: string;
}

const newestFirst = (scopes: readonly ScopeSlot[]) => [...scopes].reverse();

/** Enter leaves a one-line field in the side panel, Escape any field there, once nothing took them. */
function leavesField(facts: PressFacts): boolean {
	if (facts.chord || facts.field?.pane !== "panel") {
		return false;
	}
	return facts.key === "Escape" || (facts.key === "Enter" && !facts.field.multiline);
}

/** Which scopes a step of the order offers the key to, and how far each may act on it. */
type Step = [(s: ScopeSlot) => boolean, Reach];

/**
 * The order when nothing is typed in and no focused control uses the key: the player's keys; the
 * active pane's scopes and its lists; the page's list for its moves; the app; last, a list with no
 * cursor for the moves that put one in it.
 */
function ordinaryOrder(active: Pane): Step[] {
	const here = (s: ScopeSlot) => s.pane === active;
	return [
		[(s) => s.layer === "player", "all"],
		[(s) => s.layer === "pane" && here(s), "all"],
		[(s) => s.layer === "list" && here(s), "all"],
		[(s) => active !== "main" && s.layer === "list" && s.pane === "main", "moves"],
		[(s) => s.layer === "app", "all"],
		[(s) => s.layer === "entry" && (here(s) || s.pane === "main"), "moves"],
	];
}

/** The order while typing in a field: the field's pane for what fields leave, then the ⌘ keys. */
function typingOrder(facts: PressFacts): Step[] {
	return [
		[(s) => s.layer === "pane" && s.pane === facts.field?.pane, "field"],
		[(s) => s.layer === "app", "anywhere"],
	];
}

/** The order a key press is offered in; see the module's comment. */
export function routeKey(scopes: readonly ScopeSlot[], facts: PressFacts): KeyRoute {
	const top = newestFirst(scopes);
	const turns: Turn[] = [];
	const offer = (s: ScopeSlot, reach: Reach) => {
		if (!turns.some((t) => t.id === s.id)) {
			turns.push({ id: s.id, reach });
		}
	};
	const follow = (steps: Step[]) => {
		for (const [keep, reach] of steps) {
			for (const s of top.filter(keep)) {
				offer(s, reach);
			}
		}
	};

	// Overlays over the newest question, menu or picker, then it, and nothing under it.
	for (const s of top) {
		if (s.layer === "modal") {
			offer(s, "all");
			return { turns, leave: null, why: "an open question, menu or picker has the keys" };
		}
		if (s.layer === "overlay" && !facts.typing) {
			offer(s, "all");
		}
	}
	if (facts.typing) {
		follow(typingOrder(facts));
		return {
			turns,
			leave: leavesField(facts) ? "field" : null,
			why: "typing: the field keeps its keys",
		};
	}
	if (facts.native) {
		return { turns, leave: null, why: "the focused control uses this key itself" };
	}
	follow(ordinaryOrder(facts.active));
	const leave = facts.active === "panel" && facts.key === "Escape" && !facts.chord;
	return { turns, leave: leave ? "panel" : null, why: "nothing here uses this key" };
}

/** What `usesKeyItself` needs to know of the focused element: its role, written or implied. */
export type ControlRole = string | null;

const ARROWS = ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"];

/**
 * The keys a focused control acts on by itself, by its role. Space is none of them: it is
 * play/pause wherever the focus is, and Enter presses the control instead.
 */
const OWN_KEYS: Readonly<Record<string, ReadonlySet<string>>> = {
	button: new Set(["Enter"]),
	link: new Set(["Enter"]),
	radio: new Set(ARROWS),
	// Tabs are always side by side here, so Up and Down go on to the page's list.
	tab: new Set(["Enter", "ArrowLeft", "ArrowRight", "Home", "End"]),
	slider: new Set([...ARROWS, "Home", "End", "PageUp", "PageDown"]),
};

/**
 * Whether the focused control acts on this key by itself: a button on Enter, a slider on the
 * arrows. Only bare keys: ⌘, Ctrl and ⌥ keys are the app's.
 */
export function usesKeyItself(role: ControlRole, key: string, chord: boolean): boolean {
	return !chord && role !== null && (OWN_KEYS[role]?.has(key) ?? false);
}

/** Controls that Enter does not press by itself, as it does a button. */
const PRESSED_ON_ENTER: ReadonlySet<string> = new Set(["checkbox", "switch"]);

/** Whether this key presses the focused control for it: Enter on a checkbox or a switch. */
export function pressesForIt(role: ControlRole, key: string, chord: boolean): boolean {
	return !chord && key === "Enter" && role !== null && PRESSED_ON_ENTER.has(role);
}
