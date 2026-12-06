/** What differs between macOS, Windows and Linux in wording and in what the webview can do.
 * Shortcut handlers already accept both ⌘ and Ctrl; only the labels change. */

import { useSyncExternalStore } from "react";

export type Platform = "mac" | "windows" | "linux";

/** The platform a webview with this user agent runs on. Anything unrecognised (tests, markup
 * made ahead of time) counts as a Mac. */
export function platformOf(userAgent: string): Platform {
	if (/Windows/.test(userAgent)) {
		return "windows";
	}
	if (/Macintosh|Mac OS X/.test(userAgent)) {
		return "mac";
	}
	return /Linux|X11/.test(userAgent) ? "linux" : "mac";
}

export const PLATFORM = platformOf(typeof navigator === "undefined" ? "" : navigator.userAgent);
export const isMac = PLATFORM === "mac";
export const isWindows = PLATFORM === "windows";
export const isLinux = PLATFORM === "linux";

/** The system file manager, as it reads after "Show in". Linux desktops each have their own. */
export const FILE_MANAGER = { mac: "Finder", windows: "File Explorer", linux: "the file manager" }[
	PLATFORM
];
/** Where deleted files go. */
export const TRASH = isWindows ? "Recycle Bin" : "Trash";
/** Whether what is deleted from a USB drive can be put back: macOS and Linux keep a Trash on
 * the drive itself, Windows has no Recycle Bin there. */
export const DRIVES_HAVE_TRASH = !isWindows;

/** A shortcut written with Mac symbols, for this platform: `⌘K` → `Ctrl+K`, `⌘⌫` → `Del`. */
export function keyLabel(keys: string, mac = isMac): string {
	if (mac) {
		return keys;
	}
	const names: Record<string, string> = { "⌘": "Ctrl", "⌥": "Alt", "⇧": "Shift" };
	return (
		keys
			.replaceAll("⌘⌫", "Del")
			.replaceAll("↵", "Enter")
			.replaceAll("⌫", "Backspace")
			// A modifier on its own (“with ⌥”) is a word; one before a key joins it with “+”.
			.replace(/([⌘⌥⇧])(?=[\s)]|$)/gu, (m) => names[m] ?? m)
			.replace(/[⌘⌥⇧]/gu, (m) => `${names[m] ?? m}+`)
	);
}

const neverChanges = () => () => undefined;

/**
 * {@link keyLabel} for what is on screen from the first paint (the sidebar, the bars). That
 * markup is made ahead of time with Mac wording, and React keeps an attribute it finds there, so
 * this starts from the Mac label and switches to this platform's once the page is live.
 */
export function useKeyLabel(keys: string): string {
	return useSyncExternalStore(
		neverChanges,
		() => keyLabel(keys),
		() => keyLabel(keys, true),
	);
}
