import {
	type PointerEvent as ReactPointerEvent,
	useCallback,
	useId,
	useRef,
	useSyncExternalStore,
} from "react";
import type { Track } from "#/lib/api.ts";
import type { DragSession } from "#/lib/drag-session.ts";
import { laidOutRect } from "#/lib/list-motion.ts";
import { LEAVE_MOTION, popMotion, reducedMotion } from "#/lib/motion.ts";
import type { OrderKey, Placement, Side, SidebarGroup } from "#/lib/sidebar-order.ts";
import type { SmartRowKey } from "#/lib/smart-rows.ts";

/**
 * Dragging things inside the app with the pointer: songs onto playlists and tags, and sidebar
 * items into a new order. The app draws the dragged thing itself (`DragLayer`), so it can grow
 * out of what was picked up, say what a drop would do, fly into where it lands and back to where
 * it came from when it lands nowhere. Native drag and drop shows a still picture instead.
 *
 * A source starts a drag from its `pointerdown` (`startDrag`); a target is any element given a
 * `useDropZone` ref. Zones nest: the innermost one with something to say about the dragged
 * thing is the one aimed at.
 */

type Pixels = number;
type Milliseconds = number;

export interface Point {
	x: Pixels;
	y: Pixels;
}

/** Songs being carried: picked from a list, or a whole album. */
export interface SongsDrag {
	type: "songs";
	tracks: readonly Track[];
	/** The first line of the dragged card: a title, an album, or "12 songs". */
	title: string;
	/** Its second line: the artist, or nothing. */
	subtitle: string;
	/** Whose artwork the card shows. */
	coverTrackId: number | null;
	/** The album tile it was picked up from, when it was one. */
	albumKey: string | null;
}

/** `tracks` as a drag: named by the song, or by how many there are and the artist they share. */
export function songsDrag(
	tracks: readonly Track[],
	album?: { key: string; name: string },
): SongsDrag {
	const first = tracks[0];
	const artist =
		first !== undefined && tracks.every((t) => t.artist === first.artist) ? first.artist : "";
	const title =
		album?.name ??
		(tracks.length === 1 && first !== undefined
			? first.title
			: `${tracks.length.toLocaleString()} songs`);
	return {
		type: "songs",
		tracks,
		title,
		subtitle: artist,
		coverTrackId: first?.id ?? null,
		albumKey: album?.key ?? null,
	};
}

/** The ids of the songs being carried from a song list (not from an album tile). */
export function carriedSongIds(payload: DragPayload | null): ReadonlySet<number> {
	return payload?.type === "songs" && payload.albumKey === null
		? new Set(payload.tracks.map((t) => t.id))
		: EMPTY_IDS;
}
const EMPTY_IDS: ReadonlySet<number> = new Set();

/** A sidebar item being moved to another place in its list (a tag also under another tag). */
export type SidebarItemDrag =
	| { type: "group"; group: SidebarGroup; label: string }
	| { type: "playlist"; key: OrderKey; label: string }
	/** A smart playlist or a folder of them. */
	| { type: "smart"; key: SmartRowKey; label: string }
	/** `name` is the tag's full name, `A/B`. */
	| { type: "tag"; name: string; label: string };

/** A name chip in a field of the metadata editor, moved to another place among its field's names. */
export interface ChipDrag {
	type: "chip";
	/** Which field's chips: a chip moves only among its own. */
	field: string;
	name: string;
}

/** A song waiting in the play queue, moved to another place in it. */
export interface QueueDrag {
	type: "queue";
	/** Its place in the queue and its id (`queueKey`), so a queue that changed meanwhile is told. */
	key: string;
}

/** A row of a filter builder, moved to another place among its rows. */
export interface RuleRowDrag {
	type: "ruleRow";
	/** Which builder's rows: a row moves only among its own. */
	list: string;
	key: string;
}

/** Rows of a file pane (files and folders of the library or of one place), carried to a folder. */
export interface FilesDrag extends DragSession {
	type: "files";
}

export type DragPayload =
	| SongsDrag
	| SidebarItemDrag
	| ChipDrag
	| QueueDrag
	| RuleRowDrag
	| FilesDrag;

/** True for what a folded group or tag opens up for when it rests on it: songs, or a tag. */
export const opensFolds = (payload: DragPayload) =>
	payload.type === "songs" || payload.type === "tag";

/** True for a sidebar item being moved. */
export const isSidebarItem = (payload: DragPayload): payload is SidebarItemDrag =>
	payload.type === "group" ||
	payload.type === "playlist" ||
	payload.type === "smart" ||
	payload.type === "tag";

/** Where on a target a drop would go: beside it in its list, or inside it. */
export type DropSide = Side | "into";

/** What dropping here would do, said on the dragged card; or why it cannot be dropped here. */
export type DropVerdict = { accepts: true; verb: string } | { accepts: false; reason: string };

/**
 * How the target shows it is aimed at: the whole row lit and lifted, an area too large to lift
 * lit, a line on the side the drop goes, or nothing (the list already shows the item in its new
 * place).
 */
export type DropMark = "row" | "area" | "line" | "none";

/** True for an aim at something that takes what is carried into itself, not beside it. */
export const takesIn = (aim: Aim | null): boolean =>
	aim !== null && aim.verdict.accepts && (aim.mark === "row" || aim.mark === "area");

export interface Aim {
	side: DropSide;
	verdict: DropVerdict;
	mark: DropMark;
	/** Where in its list a moved sidebar item would go, for the list to show it there already. */
	place?: Placement | undefined;
}

/** A zone's answer for where the pointer is: an aim, "hold" to keep the last aim, or `null` to pass to the zone around it. */
export type AimAnswer = Aim | "hold" | null;

/** A drop zone's aim, with which zone gave it. */
export interface ZoneAim extends Aim {
	zone: string;
}

/** What the dragged card flies into once dropped: the target, or the item's own (moved) row. */
export type Landing = "zone" | "origin";

export interface DropZone {
	/**
	 * What a drop of `payload` would do at `share` of the way down the zone (0 top, 1 bottom) and
	 * `across` of the way along it (0 left, 1 right).
	 */
	aim?: ((payload: DragPayload, share: number, across: number) => AimAnswer) | undefined;
	/** Carries out the drop it aimed, on `element` (the zone's); returns where the card lands. */
	drop?: ((payload: DragPayload, side: DropSide, element: HTMLElement) => Landing) | undefined;
	/** Called once the drag has rested on the zone a moment: a folded group or tag opens. */
	rest?: ((payload: DragPayload) => void) | undefined;
}

type Phase =
	| { kind: "dragging" }
	/** Dropped: the card flies into `into` and goes. */
	| { kind: "landing"; into: DOMRect; landing: Landing }
	/** Dropped nowhere, or cancelled: the card flies back to where it was picked up. */
	| { kind: "returning" };

export interface DragSnapshot {
	payload: DragPayload;
	/** Where the dragged thing was on screen when it was picked up. */
	origin: DOMRect;
	/** Where the pointer holds the card, from the card's top left. */
	grab: Point;
	/** What the card shows a copy of, where it was picked up; `null` for a card drawn from the payload. */
	face: HTMLElement | null;
	aim: ZoneAim | null;
	phase: Phase;
}

/** The pointer has to travel this far with the button down before a press becomes a drag. */
const DRAG_THRESHOLD: Pixels = 5;
/** How long the drag rests on a zone before its `rest` runs. */
const REST_MS: Milliseconds = 650;
/** Within this of a scrolling list's top or bottom edge, the list scrolls towards it. */
const SCROLL_EDGE: Pixels = 36;
/** How far it scrolls per frame at the very edge. */
const SCROLL_STEP: Pixels = 12;
/** Where a small card sits from the pointer. */
const CARD_GRAB: Point = { x: -14, y: -12 };

/** Marks an element as a drop zone; holds its id in the registry. */
const ZONE_ATTRIBUTE = "data-drop-zone";
/** Set on the zone being aimed at, for its look in `styles.css`. */
const MARK_ATTRIBUTE = "data-drop-mark";
const VERDICT_ATTRIBUTE = "data-drop-verdict";
const SIDE_ATTRIBUTE = "data-drop-side";
/** Marks a list whose items move with the pointer: in the gaps between them, an item keeps its new place. */
const DROP_HOLD_ATTRIBUTE = "data-drop-hold";
export const DROP_HOLD = { [DROP_HOLD_ATTRIBUTE]: "" } as const;
/** Marks a scrolling list that scrolls when a drag nears its edge. */
export const DRAG_SCROLL_ATTRIBUTE = "data-drag-scroll";
export const DRAG_SCROLL = { [DRAG_SCROLL_ATTRIBUTE]: "" } as const;
/** Inside one of these a press never starts a drag (a text field, a control of its own). */
const NO_DRAG = "input, textarea, select, [contenteditable=true], [data-no-drag]";

const zones = new Map<string, { zone: DropZone; element: HTMLElement | null }>();

let snapshot: DragSnapshot | null = null;
const snapshotListeners = new Set<() => void>();
let pointer: Point = { x: 0, y: 0 };
const pointerListeners = new Set<(at: Point) => void>();

function publish(next: DragSnapshot | null) {
	snapshot = next;
	for (const listener of snapshotListeners) {
		listener();
	}
}

function subscribe(listener: () => void) {
	snapshotListeners.add(listener);
	return () => snapshotListeners.delete(listener);
}

/** The drag going on now, if any; for the layer that draws it. */
export function useDragSnapshot(): DragSnapshot | null {
	return useSyncExternalStore(subscribe, () => snapshot);
}

/** What is being dragged; changes only when a drag starts or ends. */
export function useDragPayload(): DragPayload | null {
	return useSyncExternalStore(subscribe, () => snapshot?.payload ?? null);
}

/**
 * What is being carried away from where it was, for dimming it there: while dragging, and while
 * its card flies back. Once dropped it is back at once, as the card flies into its target.
 */
export function useCarried(): DragPayload | null {
	return useSyncExternalStore(subscribe, () =>
		snapshot !== null && snapshot.phase.kind !== "landing" ? snapshot.payload : null,
	);
}

/** Where a drop would go now; changes as the drag moves from target to target. */
export function useDropAim(): ZoneAim | null {
	return useSyncExternalStore(subscribe, () => snapshot?.aim ?? null);
}

/** Follows the pointer during a drag, without a render per move. */
export function onDragPointer(listener: (at: Point) => void): () => void {
	pointerListeners.add(listener);
	listener(pointer);
	return () => pointerListeners.delete(listener);
}

/** Ends the drag once its card has landed or come back; called by the layer. */
export function finishDrag() {
	clearMark();
	publish(null);
}

/**
 * A ref making its element a drop zone. `zone` is read when the drag needs it, so it may change
 * every render.
 */
export function useDropZone(zone: DropZone): (element: HTMLElement | null) => void {
	const id = useId();
	const entry = useRef({ zone, element: null as HTMLElement | null });
	entry.current.zone = zone;
	return useCallback(
		(element: HTMLElement | null) => {
			if (element === null) {
				if (zones.get(id) === entry.current) {
					zones.delete(id);
				}
				entry.current.element = null;
				return;
			}
			element.setAttribute(ZONE_ATTRIBUTE, id);
			entry.current.element = element;
			zones.set(id, entry.current);
		},
		[id],
	);
}

/** How far down and along `element` the pointer is: 0 at its top or left, 1 at its bottom or right. */
function sharesOf(element: Element, at: Point): { down: number; across: number } {
	// Where it is laid out, not where it is drawn while it slides aside: a row passing under the
	// pointer mid-slide would otherwise send the dragged item back the way it came.
	const rect = laidOutRect(element);
	const clamp = (n: number) => Math.min(1, Math.max(0, n));
	return {
		down: clamp(rect.height > 0 ? (at.y - rect.top) / rect.height : 0.5),
		across: clamp(rect.width > 0 ? (at.x - rect.left) / rect.width : 0.5),
	};
}

/** The zone the pointer is over that has something to say, and the innermost one that rests. */
function hitTest(
	at: Point,
	payload: DragPayload,
): { aim: AimAnswer; aimZone: string | null; restZone: string | null } {
	const zoneAt = (from: Element | null | undefined) => from?.closest(`[${ZONE_ATTRIBUTE}]`) ?? null;
	let restZone: string | null = null;
	for (
		let element = zoneAt(document.elementFromPoint(at.x, at.y));
		element !== null;
		element = zoneAt(element.parentElement)
	) {
		const id = element.getAttribute(ZONE_ATTRIBUTE) ?? "";
		const zone = zones.get(id)?.zone;
		if (restZone === null && zone?.rest) {
			restZone = id;
		}
		const shares = sharesOf(element, at);
		const aim = zone?.aim?.(payload, shares.down, shares.across) ?? null;
		if (aim !== null) {
			return { aim, aimZone: id, restZone };
		}
	}
	return { aim: null, aimZone: null, restZone };
}

/**
 * True when `at` is in a gap of the list the current aim places the item in (between two rows or
 * chips): the item keeps its new place there instead of jumping back to its old one.
 */
function inGapOf(current: ZoneAim | null, at: Point): boolean {
	const zone = current?.place === undefined ? null : zones.get(current.zone)?.element;
	const list = document.elementFromPoint(at.x, at.y)?.closest(`[${DROP_HOLD_ATTRIBUTE}]`);
	return zone != null && list != null && list.contains(zone);
}

/** The aim a hit test makes of the current one: kept on "hold", else the new one or none. */
function nextAim(
	hit: ReturnType<typeof hitTest>,
	current: ZoneAim | null,
	at: Point,
): ZoneAim | null {
	if (hit.aim === "hold" || (hit.aim === null && inGapOf(current, at))) {
		return current;
	}
	return hit.aim === null || hit.aimZone === null ? null : { ...hit.aim, zone: hit.aimZone };
}

/** The zone element marked as aimed at, and its lift while it is. */
let marked: { element: HTMLElement; lift: Animation | null } | null = null;

function clearMark() {
	if (marked === null) {
		return;
	}
	const { element, lift } = marked;
	marked = null;
	element.removeAttribute(MARK_ATTRIBUTE);
	element.removeAttribute(VERDICT_ATTRIBUTE);
	element.removeAttribute(SIDE_ATTRIBUTE);
	if (lift !== null) {
		const from = getComputedStyle(element).scale;
		lift.cancel();
		if (!reducedMotion() && element.isConnected) {
			element.animate([{ scale: from === "none" ? "1" : from }, { scale: "1" }], LEAVE_MOTION);
		}
	}
}

function mark(aim: ZoneAim | null) {
	const element = aim === null ? null : (zones.get(aim.zone)?.element ?? null);
	if (marked !== null && marked.element !== element) {
		clearMark();
	}
	if (aim === null || element === null || aim.mark === "none") {
		clearMark();
		return;
	}
	element.setAttribute(MARK_ATTRIBUTE, aim.mark);
	element.setAttribute(VERDICT_ATTRIBUTE, aim.verdict.accepts ? "accept" : "refuse");
	element.setAttribute(SIDE_ATTRIBUTE, aim.side);
	if (marked === null) {
		// A row that would take the drop rises a little to meet it.
		const lifts = aim.mark === "row" && aim.verdict.accepts && !reducedMotion();
		const lift = lifts
			? element.animate([{ scale: "1" }, { scale: "1.03" }], { ...popMotion(), fill: "forwards" })
			: null;
		marked = { element, lift };
	}
}

const sameAim = (a: ZoneAim | null, b: ZoneAim | null) =>
	a === b ||
	(a !== null &&
		b !== null &&
		a.zone === b.zone &&
		a.side === b.side &&
		a.mark === b.mark &&
		a.place?.list === b.place?.list &&
		a.place?.target === b.place?.target &&
		a.place?.side === b.place?.side &&
		a.verdict.accepts === b.verdict.accepts &&
		(a.verdict.accepts ? a.verdict.verb : a.verdict.reason) ===
			(b.verdict.accepts ? b.verdict.verb : b.verdict.reason));

/** The scrolling list under the pointer that a drag near its edge scrolls. */
function scrollStep(at: Point): { list: Element; by: Pixels } | null {
	const list = document.elementFromPoint(at.x, at.y)?.closest(`[${DRAG_SCROLL_ATTRIBUTE}]`);
	if (!list) {
		return null;
	}
	const rect = list.getBoundingClientRect();
	const fromTop = at.y - rect.top;
	const fromBottom = rect.bottom - at.y;
	if (fromTop < SCROLL_EDGE) {
		return { list, by: -SCROLL_STEP * (1 - Math.max(0, fromTop) / SCROLL_EDGE) };
	}
	if (fromBottom < SCROLL_EDGE) {
		return { list, by: SCROLL_STEP * (1 - Math.max(0, fromBottom) / SCROLL_EDGE) };
	}
	return null;
}

export interface DragStart {
	/** What to carry; read once the press has moved far enough. `null` cancels the drag. */
	payload: () => DragPayload | null;
	/** The element picked up: where the card comes from, and goes back to. */
	origin: HTMLElement;
	/**
	 * For a sidebar row: the card is a copy of this, held where it was grabbed (the row, while
	 * `origin` may be the row with its subtags).
	 */
	face?: HTMLElement;
	/** Started by a finger too: for a handle the page does not scroll from (`touch-none`). */
	byTouch?: boolean;
}

/** True while a press is waiting to become a drag, or a drag is going on. */
let busy = false;

/**
 * Starts watching a press for a drag. Call from the source's `onPointerDown`; nothing happens
 * until the pointer travels `DRAG_THRESHOLD` with the button down, so a click is still a click.
 */
export function startDrag(event: ReactPointerEvent, start: DragStart) {
	if (
		busy ||
		event.button !== 0 ||
		(event.pointerType === "touch" && start.byTouch !== true) ||
		event.metaKey ||
		event.ctrlKey ||
		event.shiftKey ||
		event.altKey ||
		(event.target instanceof Element && event.target.closest(NO_DRAG) !== null)
	) {
		return;
	}
	busy = true;
	const pressedAt: Point = { x: event.clientX, y: event.clientY };
	let dragging = false;
	let restTimer: ReturnType<typeof setTimeout> | null = null;
	let restZone: string | null = null;
	let frame = 0;

	// A link or image would start the webview's own drag; this one is the app's.
	const blockNative = (e: DragEvent) => e.preventDefault();
	const swallowClick = (e: MouseEvent) => {
		e.preventDefault();
		e.stopPropagation();
	};

	const cleanUp = () => {
		window.removeEventListener("pointermove", onMove, true);
		window.removeEventListener("pointerup", onUp, true);
		window.removeEventListener("pointercancel", onCancel, true);
		window.removeEventListener("keydown", onKey, true);
		window.removeEventListener("blur", onCancel);
		window.removeEventListener("dragstart", blockNative, true);
		if (restTimer !== null) {
			clearTimeout(restTimer);
		}
		cancelAnimationFrame(frame);
		document.documentElement.removeAttribute("data-dragging");
		busy = false;
	};

	const aimAt = (at: Point) => {
		const current = snapshot;
		if (current === null) {
			return;
		}
		const hit = hitTest(at, current.payload);
		const aim = nextAim(hit, current.aim, at);
		if (!sameAim(aim, current.aim)) {
			publish({ ...current, aim });
		}
		mark(aim);
		if (hit.restZone !== restZone) {
			restOn(hit.restZone, current.payload);
		}
	};

	/** Starts waiting for the drag to rest on `zone`, forgetting the zone it was on. */
	const restOn = (zone: string | null, payload: DragPayload) => {
		restZone = zone;
		if (restTimer !== null) {
			clearTimeout(restTimer);
			restTimer = null;
		}
		const rest = zone === null ? undefined : zones.get(zone)?.zone.rest;
		if (rest) {
			restTimer = setTimeout(() => rest(payload), REST_MS);
		}
	};

	const scrollFrame = () => {
		const step = scrollStep(pointer);
		if (step !== null) {
			step.list.scrollTop += step.by;
			aimAt(pointer);
		}
		frame = requestAnimationFrame(scrollFrame);
	};

	const begin = (at: Point) => {
		const payload = start.payload();
		if (payload === null) {
			cleanUp();
			return;
		}
		dragging = true;
		const origin = start.origin.getBoundingClientRect();
		const face = start.face ?? null;
		window.getSelection()?.removeAllRanges();
		document.documentElement.setAttribute("data-dragging", "");
		publish({
			payload,
			origin,
			grab:
				face === null ? CARD_GRAB : { x: pressedAt.x - origin.left, y: pressedAt.y - origin.top },
			face,
			aim: null,
			phase: { kind: "dragging" },
		});
		aimAt(at);
		frame = requestAnimationFrame(scrollFrame);
	};

	const end = (dropped: boolean) => {
		const current = snapshot;
		cleanUp();
		if (!dragging || current === null) {
			return;
		}
		// The release (or Escape) is the end of the drag, not a click on what is under it.
		window.addEventListener("click", swallowClick, true);
		setTimeout(() => window.removeEventListener("click", swallowClick, true), 0);
		const aim = current.aim;
		const target = aim === null ? undefined : zones.get(aim.zone);
		const element = target?.element ?? null;
		if (
			!dropped ||
			aim === null ||
			!aim.verdict.accepts ||
			target?.zone.drop === undefined ||
			element === null
		) {
			clearMark();
			publish({ ...current, phase: { kind: "returning" } });
			return;
		}
		const landing = target.zone.drop(current.payload, aim.side, element);
		const into =
			landing === "origin" && start.origin.isConnected
				? start.origin.getBoundingClientRect()
				: element.getBoundingClientRect();
		clearMark();
		publish({ ...current, phase: { kind: "landing", into, landing } });
	};

	function onMove(e: PointerEvent) {
		pointer = { x: e.clientX, y: e.clientY };
		if (!dragging) {
			if (Math.hypot(pointer.x - pressedAt.x, pointer.y - pressedAt.y) < DRAG_THRESHOLD) {
				return;
			}
			begin(pointer);
			if (!dragging) {
				return;
			}
		}
		e.preventDefault();
		for (const listener of pointerListeners) {
			listener(pointer);
		}
		aimAt(pointer);
	}
	function onUp() {
		end(true);
	}
	function onCancel() {
		end(false);
	}
	function onKey(e: KeyboardEvent) {
		if (e.key === "Escape" && dragging) {
			e.preventDefault();
			e.stopPropagation();
			end(false);
		}
	}

	pointer = pressedAt;
	window.addEventListener("pointermove", onMove, true);
	window.addEventListener("pointerup", onUp, true);
	window.addEventListener("pointercancel", onCancel, true);
	window.addEventListener("keydown", onKey, true);
	window.addEventListener("blur", onCancel);
	window.addEventListener("dragstart", blockNative, true);
}
