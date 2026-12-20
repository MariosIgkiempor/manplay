import type { ReactNode } from "react";
import { useSyncExternalStore } from "react";
import type { HeaderMenuEntry } from "#/components/header-menu.tsx";
import type { MenuEntry } from "#/components/menu.tsx";
import { feel } from "#/lib/haptics.ts";
import type { TrackMenu } from "#/lib/track-menu.tsx";

/** A row of a menu as the phone's sheet draws it: a right-click menu's or a header's `⋯` one. */
export type SheetEntry = MenuEntry | HeaderMenuEntry;

/** What the phone's one menu sheet is open for: songs, with their tags, or a plain list of rows. */
export type PhoneMenu =
	| { kind: "songs"; menu: TrackMenu }
	| {
			kind: "entries";
			/** What the menu is of, for a screen reader. */
			name: string;
			/** Shown over the rows: what they act on. */
			head?: ReactNode;
			entries: readonly SheetEntry[];
	  };

/** One sheet for the whole app, so what opens it only says what it is for. Null while it is shut. */
let shown: PhoneMenu | null = null;
const listeners = new Set<() => void>();

function set(next: PhoneMenu | null) {
	shown = next;
	for (const listener of listeners) {
		listener();
	}
}

export const openPhoneMenu = (menu: PhoneMenu) => set(menu);

/** Opens the sheet for what a finger pressed and held, or for its button; only holding is felt. */
export function openHeldMenu(menu: PhoneMenu, by: { source: string }) {
	if (by.source === "touch") {
		feel("press");
	}
	set(menu);
}

export const closePhoneMenu = () => set(null);

export function usePhoneMenu(): PhoneMenu | null {
	return useSyncExternalStore(
		(listener) => {
			listeners.add(listener);
			return () => listeners.delete(listener);
		},
		() => shown,
		() => shown,
	);
}
