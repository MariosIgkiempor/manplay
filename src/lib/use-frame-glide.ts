import { useCallback } from "react";
import { type ListMotionOptions, useListMotion } from "#/lib/list-motion.ts";
import { popMotion } from "#/lib/motion.ts";
import { glideOnFoot } from "#/lib/use-foot-glide.ts";

/**
 * A ref that glides a popup's frame to its new height as what it holds changes, with the parts in
 * it marked `LIST_EDGE` (the frame itself, its well) and the rows under them. The edge away from
 * what the popup opened from is the one that travels.
 */
export function useFrameGlide({
	movesOnly,
}: ListMotionOptions = {}): (frame: HTMLElement | null) => (() => void) | undefined {
	const moveParts = useListMotion({ movesOnly });
	return useCallback(
		(frame: HTMLElement | null) => {
			if (frame === null) {
				return undefined;
			}
			const stopParts = moveParts(frame);
			const stopFrame = glideOnFoot(frame, { motion: popMotion, top: () => frame.offsetTop });
			return () => {
				stopParts?.();
				stopFrame();
			};
		},
		[moveParts],
	);
}
