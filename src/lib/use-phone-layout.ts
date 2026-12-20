import { useMediaQuery } from "#/lib/use-media-query.ts";

/** Narrower than this, the app has tabs at its foot in place of the sidebar. Tailwind's `sm`. */
const PHONE_QUERY = "(max-width: 639px)";

/** Whether the window is that narrow now, for what is decided once as the app opens. */
export function inPhoneLayout(): boolean {
	return typeof window !== "undefined" && window.matchMedia(PHONE_QUERY).matches;
}

/**
 * Whether the window is as narrow as a phone. Only about the room there is: what the device can
 * do is `useDevice`, and how it is pointed at is `useTouch`.
 */
export function usePhoneLayout(): boolean {
	return useMediaQuery(PHONE_QUERY);
}

/**
 * Whether the app is used with a finger: a tap does the main thing, and nothing waits for the
 * pointer to rest on it. `pointer-coarse:` is the same question in classes.
 */
export function useTouch(): boolean {
	return useMediaQuery("(pointer: coarse)");
}
