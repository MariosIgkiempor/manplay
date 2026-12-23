import { useCallback } from "react";
import { useListMotion } from "#/lib/list-motion.ts";
import { popMotion } from "#/lib/motion.ts";
import { glideOnFoot } from "#/lib/use-foot-glide.ts";

/** Which side of its button a popup is on: over it, its foot is what stays. */
const isOver = (popup: HTMLElement) => popup.getAttribute("data-side") === "top";

/**
 * A ref that glides a popup's frame to its new height as what it holds changes, with the parts in
 * it marked `LIST_EDGE` (the frame itself, its well) and the rows under them. The edge away from
 * the button it opened from is the one that travels.
 */
export function useFrameGlide(): (frame: HTMLElement | null) => (() => void) | undefined {
	const moveParts = useListMotion();
	return useCallback(
		(frame: HTMLElement | null) => {
			if (frame === null) {
				return undefined;
			}
			const stopParts = moveParts(frame);
			const stopFrame = glideOnFoot(frame, { motion: popMotion, onFoot: () => isOver(frame) });
			return () => {
				stopParts?.();
				stopFrame();
			};
		},
		[moveParts],
	);
}
