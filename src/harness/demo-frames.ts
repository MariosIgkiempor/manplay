import { replaceStorage, sandboxStorage } from "#/lib/tutorial-storage.ts";
import type { FakeDevice } from "./fake-backend.ts";

/**
 * The website's demo shows the app twice on one page: a computer and an iPhone, each in a frame
 * of its own. A frame is told by its name, which it keeps as it reloads and moves from page to
 * page, where `?device=iphone` is lost; a window opened as the iPhone by itself takes the name too.
 */
const FRAME_NAMES = {
	computer: "dubpl8-computer",
	iphone: "dubpl8-iphone",
} as const satisfies Record<FakeDevice, string>;

/** The search parameter that opens the demo as an iPhone, in a frame or a window of its own. */
export const DEVICE_PARAMETER = "device";

/** The device this window is on the website's page; null in a window of its own. */
export function demoFrameDevice(): FakeDevice | null {
	if (window.parent === window) {
		return null;
	}
	const found = Object.entries(FRAME_NAMES).find(([, name]) => name === window.name);
	return found === undefined ? null : (found[0] as FakeDevice);
}

function frameOf(device: FakeDevice): HTMLIFrameElement | null {
	try {
		return window.parent.document.querySelector(`iframe[name="${FRAME_NAMES[device]}"]`);
	} catch {
		// A page of another origin holds this frame: there is nothing beside it to reach.
		return null;
	}
}

/** The window of the other device's frame, or null while this one stands alone. */
export function windowBeside(device: FakeDevice): Window | null {
	const own = demoFrameDevice();
	return own === null || own === device ? null : (frameOf(device)?.contentWindow ?? null);
}

/**
 * Whether the page shows `device` in the other frame, loaded already or not. A narrow page shows
 * the iPhone alone: the computer's frame is there but not laid out, so it never loads.
 */
export function standsBeside(device: FakeDevice): boolean {
	const own = demoFrameDevice();
	return own !== null && own !== device && (frameOf(device)?.getClientRects().length ?? 0) > 0;
}

/**
 * The device the made-up library runs on. An iPhone's browser is one; so is a page opened with
 * `?device=iphone`.
 */
export function madeUpDevice(): FakeDevice {
	const framed = demoFrameDevice();
	if (framed !== null) {
		return framed;
	}
	if (new URLSearchParams(window.location.search).get(DEVICE_PARAMETER) === "iphone") {
		window.name = FRAME_NAMES.iphone;
	}
	return /iPhone/.test(navigator.userAgent) || window.name === FRAME_NAMES.iphone
		? "iphone"
		: "computer";
}

/** `storage` as one the iPhone has to itself: its keys are kept there under names of their own. */
export function phoneStorage(storage: Storage): Storage {
	const named = (key: string) => `iphone:${key}`;
	const own = () => {
		const start = named("");
		const keys = Array.from({ length: storage.length }, (_, index) => storage.key(index) ?? "");
		return keys.filter((key) => key.startsWith(start)).map((key) => key.slice(start.length));
	};
	return {
		get length() {
			return own().length;
		},
		key: (index) => own()[index] ?? null,
		getItem: (key) => storage.getItem(named(key)),
		setItem: (key, value) => storage.setItem(named(key), value),
		removeItem: (key) => storage.removeItem(named(key)),
		clear: () => {
			for (const key of own()) {
				storage.removeItem(named(key));
			}
		},
	};
}

/**
 * Gives the demo's iPhone storages of its own. Frames of one tab share `sessionStorage` and
 * `localStorage`, and two devices share neither: without this each would take the other's queue
 * for its own, or be reloaded into the chapter the other one is in. What is done of the tutorial
 * is the visitor's, whichever device it was done on (`sandboxStorage` keeps it shared).
 */
export function keepPhoneStorageApart() {
	if (madeUpDevice() !== "iphone") {
		return;
	}
	replaceStorage("sessionStorage", phoneStorage);
	if (demoFrameDevice() !== null) {
		replaceStorage("localStorage", sandboxStorage);
	}
}
