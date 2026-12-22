import { THEME_STORAGE_KEY } from "#/lib/theme.ts";
import { TUTORIAL_PROGRESS_KEY } from "#/lib/tutorial.ts";
import { SHORTCUTS_KEY } from "#/lib/use-shortcuts.ts";

/** What stays the person's own in the sandbox: which chapters are done, the look and the keys. */
const DEVICE_KEYS: ReadonlySet<string> = new Set([
	TUTORIAL_PROGRESS_KEY,
	THEME_STORAGE_KEY,
	SHORTCUTS_KEY,
]);

/** The parts of a `Storage` one key at a time is read and written by. */
export type KeptIn = Pick<Storage, "getItem" | "setItem" | "removeItem">;

/**
 * A `localStorage` for the tutorial's sandbox. The device's keys reach `device`; every other one
 * starts empty and is forgotten with the page. So the made-up songs never take the place of the
 * person's own queue, and a sidebar or a deck's controls they put away are there to be pointed at.
 */
export function sandboxStorage(device: KeptIn): Storage {
	const forgotten = new Map<string, string>();
	return {
		get length() {
			return forgotten.size;
		},
		key: (index) => [...forgotten.keys()][index] ?? null,
		getItem: (key) => (DEVICE_KEYS.has(key) ? device.getItem(key) : (forgotten.get(key) ?? null)),
		setItem: (key, value) => {
			if (DEVICE_KEYS.has(key)) {
				device.setItem(key, value);
			} else {
				forgotten.set(key, value);
			}
		},
		removeItem: (key) => {
			if (DEVICE_KEYS.has(key)) {
				device.removeItem(key);
			} else {
				forgotten.delete(key);
			}
		},
		clear: () => forgotten.clear(),
	};
}

/** Puts another storage in place of one of this window's, before the app reads its settings. */
export function replaceStorage(
	name: "localStorage" | "sessionStorage",
	made: (device: Storage) => Storage,
) {
	try {
		const storage = made(window[name]);
		Object.defineProperty(window, name, { configurable: true, get: () => storage });
	} catch {
		// No storage to keep apart: the app already runs without one.
	}
}
