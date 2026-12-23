import { useEffect, useLayoutEffect, useRef, useState } from "react";
import {
	getActivePane,
	PANE_ATTRIBUTE,
	paneOf,
	setActivePane,
	trackActivePane,
} from "#/lib/active-pane.ts";
import {
	type Layer,
	type Pane,
	pressesForIt,
	type Reach,
	routeKey,
	type ScopeSlot,
	usesKeyItself,
} from "#/lib/key-routing.ts";
import { isTyping, roleOf } from "#/lib/keyboard.ts";
import { isListMove } from "#/lib/list-keys.ts";
import { type ShortcutDef, worksWhileTyping } from "#/lib/shortcuts.ts";

/** Where a list's cursor goes: back to where it is, or onto the first or last row. */
export type CursorPlace = "cursor" | "first" | "last";

/** Something that takes keys, in its place in the order (`key-routing.ts`). */
export interface KeyScope {
	/** What it is, for the log. */
	name: string;
	layer: Layer;
	pane?: Pane | null;
	/** Acts on a key press it is offered, within `reach`; true when it did, which ends the key's way. */
	onKey: (e: KeyboardEvent, reach: Reach) => boolean;
	/** A list's: puts focus on its cursor, or the cursor on its first or last row. False when it cannot. */
	cursorTo?: (place: CursorPlace) => boolean;
}

/** Every scope that takes keys now, oldest first; each read when a key comes, so it is current. */
const scopes = new Map<number, () => KeyScope | null>();
let nextId = 1;

/** Adds a scope; returns what takes it away again. */
export function addKeyScope(get: () => KeyScope | null): () => void {
	const id = nextId++;
	scopes.set(id, get);
	return () => scopes.delete(id);
}

/** The scopes now, oldest first. */
function liveScopes(): [number, KeyScope][] {
	return [...scopes].flatMap(([id, get]) => {
		const scope = get();
		return scope ? [[id, scope] as [number, KeyScope]] : [];
	});
}

/**
 * Takes keys while mounted and `scope` is not null. The scope is read afresh at each key, so its
 * layer, pane and handler can change between renders without it losing its place.
 */
export function useKeyScope(scope: KeyScope | null) {
	const latest = useRef(scope);
	latest.current = scope;
	const on = scope !== null;
	useEffect(() => (on ? addKeyScope(() => latest.current) : undefined), [on]);
}

/** What had the focus, or for an item of a menu, which goes as it is chosen, what opened the menu. */
function lastingOpener(focused: Element | null): Element | null {
	const menu = focused?.closest('[role="menu"]');
	const trigger = menu && document.getElementById(menu.getAttribute("aria-labelledby") ?? "");
	return trigger ? lastingOpener(trigger) : focused;
}

/**
 * Makes an open question, menu, popover or picker the newest `modal` scope while mounted: it hears
 * every key first, `onKey` acts on the ones it answers (Escape, say), and nothing under it hears
 * any. When it goes, the focus goes back to what had it as it opened, if nothing took it.
 */
export function useModalKeys(name: string, onKey?: (e: KeyboardEvent) => boolean) {
	const latest = useRef(onKey);
	latest.current = onKey;
	// Read as it first draws: once it is on the page, something in it may have taken the focus.
	const [opener] = useState(() => lastingOpener(document.activeElement));
	useLayoutEffect(() => {
		const remove = addKeyScope(() => ({
			name,
			layer: "modal",
			onKey: (e) => latest.current?.(e) ?? false,
		}));
		return () => {
			remove();
			handFocusBack(opener);
		};
	}, [name, opener]);
}

/** Whether a question, menu, popover or picker is open and has the keys. */
export const modalOpen = (): boolean => liveScopes().some(([, scope]) => scope.layer === "modal");

/** Whether `reach` lets a scope run the action `def`, for a key press holding ⌘ or Ctrl or not. */
export function reachAllows(reach: Reach, def: ShortcutDef, mod: boolean): boolean {
	if (reach === "all") {
		return true;
	}
	if (reach === "moves") {
		return isListMove(def.id);
	}
	// A field keeps every key but the ⌘ keys of actions that work while typing.
	return reach === "anywhere" && mod && worksWhileTyping(def);
}

/** Puts focus on the cursor of the newest list in `pane` that has one (or moves it to `place`). */
export function cursorIn(pane: Pane, place: CursorPlace = "cursor"): boolean {
	for (const [, scope] of liveScopes().reverse()) {
		if (scope.pane === pane && scope.cursorTo?.(place)) {
			return true;
		}
	}
	return false;
}

/**
 * Puts the cursor on the first (or last) song of the page's song list, or of the side panel's
 * when the page has none, and focus on it. False when neither shows songs.
 */
export function focusListRow({ last = false } = {}): boolean {
	const place = last ? "last" : "first";
	return cursorIn("main", place) || cursorIn("panel", place);
}

/**
 * Hands focus back after something that had it closes (a menu, a question, a detail card): to
 * `opener` if it is still on the page, else to the cursor of the active pane's list or the
 * page's. Unless `force`, only when nothing took the focus meanwhile.
 */
export function handFocusBack(opener: Element | null, { force = false } = {}) {
	const lost = () => {
		const now = document.activeElement;
		return now === null || now === document.body || !now.isConnected;
	};
	const give = () => {
		if (!(force || lost())) {
			return;
		}
		if (opener instanceof HTMLElement && opener.isConnected && opener !== document.body) {
			opener.focus({ preventScroll: true });
			return;
		}
		cursorIn(getActivePane()) || cursorIn("main");
	};
	if (force) {
		give();
	} else {
		// What closed may still be on its way out, and what was chosen may still be taking focus.
		requestAnimationFrame(give);
	}
}

/**
 * Leaves a field in the side panel (Enter commits it, Escape after it reverted), or the side panel
 * itself (Escape): focus goes to the page's song list cursor, else to the panel, which keeps the
 * keys. A field in a detail card hands focus to the card, which stays open until the next Escape.
 */
function leave(from: Element, what: "field" | "panel") {
	const root = from.closest<HTMLElement>(`[${PANE_ATTRIBUTE}]`);
	const inCard = root?.hasAttribute("data-grow-card") ?? false;
	if (!(what === "field" && inCard) && cursorIn("main")) {
		return;
	}
	if (what === "field" && root && root !== from) {
		root.focus({ preventScroll: true });
	} else if (what === "panel") {
		setActivePane("main");
	}
}

/** Keys that only change others; pressed alone they are not worth a line in the log. */
const MODIFIERS: ReadonlySet<string> = new Set(["Meta", "Control", "Shift", "Alt"]);

/** A key press as the log writes it: "⌘⇧K", "U". */
function pressName(e: KeyboardEvent): string {
	const mods = `${e.ctrlKey ? "⌃" : ""}${e.altKey ? "⌥" : ""}${e.shiftKey ? "⇧" : ""}${e.metaKey ? "⌘" : ""}`;
	return `${mods}${e.key === " " ? "Space" : e.key}`;
}

/** In development, says in the console (verbose) who took each key or why nobody did. */
function log(e: KeyboardEvent, what: string) {
	if (import.meta.env.DEV && !MODIFIERS.has(e.key)) {
		// biome-ignore lint/suspicious/noConsole: the development build's trace of where each key went
		console.debug(`[keys] ${pressName(e)} (${getActivePane()} pane): ${what}`);
	}
}

/**
 * Whether the focused element has the key before any scope: Enter presses a focused checkbox or
 * switch (`pressesForIt`), ahead of the control's own handling, which may refuse it (a switch
 * keeps Enter for its form); a key the element took itself; a key composing text (IME).
 */
function focusedTakes(e: KeyboardEvent, target: Element | null, chord: boolean): boolean {
	if (target instanceof HTMLElement && pressesForIt(roleOf(target), e.key, chord)) {
		e.preventDefault();
		if (!e.repeat) {
			target.click();
		}
		log(e, "presses the focused control");
		return true;
	}
	if (e.defaultPrevented) {
		log(e, "taken by the focused element");
		return true;
	}
	return e.isComposing || e.keyCode === 229;
}

/** Offers a key press to the scopes in order (`routeKey`); the first that acts on it ends its way. */
function onKeyDown(e: KeyboardEvent) {
	const target = e.target instanceof Element ? e.target : null;
	const chord = e.metaKey || e.ctrlKey || e.altKey;
	if (focusedTakes(e, target, chord)) {
		return;
	}
	const typing = isTyping(target);
	const live = liveScopes();
	const byId = new Map(live);
	const slots: ScopeSlot[] = live.map(([id, s]) => ({ id, layer: s.layer, pane: s.pane ?? null }));
	const route = routeKey(slots, {
		key: e.key,
		chord,
		active: getActivePane(),
		typing,
		field:
			typing && target
				? { pane: paneOf(target), multiline: target.tagName === "TEXTAREA" }
				: undefined,
		native: usesKeyItself(roleOf(target), e.key, chord),
	});
	for (const turn of route.turns) {
		const scope = byId.get(turn.id);
		if (scope?.onKey(e, turn.reach)) {
			e.preventDefault();
			log(e, `${scope.name} (${turn.reach})`);
			return;
		}
	}
	// Escape with a field's suggestions open closes them; the next one leaves the field.
	const suggesting = target?.getAttribute("aria-expanded") === "true";
	if (route.leave && target && !suggesting) {
		e.preventDefault();
		leave(target, route.leave);
		log(e, `leaves the ${route.leave}`);
		return;
	}
	log(e, route.why);
}

/** The one listener every key goes through, and the active pane's tracking; once, in the shell. */
export function useKeyRouter() {
	useEffect(() => {
		const untrack = trackActivePane();
		window.addEventListener("keydown", onKeyDown);
		return () => {
			untrack();
			window.removeEventListener("keydown", onKeyDown);
		};
	}, []);
}
