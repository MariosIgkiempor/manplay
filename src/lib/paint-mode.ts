import { useSyncExternalStore } from "react";

/**
 * Paint mode: a tag picked as a brush, then pressed or dragged across songs to tag them without
 * selecting first. One press and drag is a stroke; its first song says whether the stroke puts
 * the tag on (the song lacks it) or takes it off (the song has it), and every song it crosses
 * follows. A stroke is undone as one.
 */
export interface Brush {
	/** The tag's full path. */
	name: string;
}

/** The songs one stroke went over, and what it does to them. */
export interface Stroke {
	adds: boolean;
	/** Song ids, in the order the stroke reached them. */
	ids: readonly number[];
}

let brush: Brush | null = null;
let stroke: Stroke | null = null;
const listeners = new Set<() => void>();

function changed() {
	for (const listener of listeners) {
		listener();
	}
}

const subscribe = (listener: () => void) => {
	listeners.add(listener);
	return () => listeners.delete(listener);
};

export function startPainting(name: string) {
	brush = { name };
	stroke = null;
	changed();
}

export function stopPainting() {
	brush = null;
	stroke = null;
	changed();
}

export function getBrush(): Brush | null {
	return brush;
}

export function useBrush(): Brush | null {
	return useSyncExternalStore(
		subscribe,
		() => brush,
		() => null,
	);
}

/** Whether a song has the tag itself (not only one below it). */
export function hasBrushTag(tags: readonly string[], name: string): boolean {
	const lower = name.toLowerCase();
	return tags.some((t) => t.toLowerCase() === lower);
}

/**
 * Starts a stroke on a song with these tags; false without a brush. The stroke adds the tag when
 * the song lacks it, else takes it off.
 */
export function beginStroke(id: number, tags: readonly string[]): boolean {
	if (brush === null) {
		return false;
	}
	stroke = { adds: !hasBrushTag(tags, brush.name), ids: [id] };
	changed();
	return true;
}

/** Takes a song into the stroke under way; false when there is none or it has the song already. */
export function extendStroke(id: number): boolean {
	if (stroke === null || stroke.ids.includes(id)) {
		return false;
	}
	stroke = { ...stroke, ids: [...stroke.ids, id] };
	changed();
	return true;
}

/** Ends the stroke under way and hands it over, or null when there was none. */
export function endStroke(): Stroke | null {
	const done = stroke;
	stroke = null;
	if (done) {
		changed();
	}
	return done;
}

/** Whether the stroke under way has gone over this song: drawn lit until the stroke lands. */
export function useInStroke(id: number): boolean {
	return useSyncExternalStore(
		subscribe,
		() => stroke?.ids.includes(id) ?? false,
		() => false,
	);
}

/**
 * The songs of a stroke whose tag really changes: songs that already have it (adding) or lack it
 * (taking off) are left out.
 */
export function strokeChanges(
	done: Stroke,
	name: string,
	tagsOf: (id: number) => readonly string[] | undefined,
): number[] {
	return done.ids.filter((id) => {
		const tags = tagsOf(id);
		return tags !== undefined && hasBrushTag(tags, name) !== done.adds;
	});
}

/** What a song row does while painting: a press starts a stroke, entering with the button held joins it. */
export function paintHandlers(id: number, tags: readonly string[]) {
	return {
		onPointerDown: (e: { button: number; preventDefault: () => void }) => {
			if (e.button === 0 && beginStroke(id, tags)) {
				e.preventDefault();
			}
		},
		onPointerEnter: (e: { buttons: number }) => {
			if ((e.buttons & 1) === 1) {
				extendStroke(id);
			}
		},
	};
}
