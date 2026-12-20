import type { ReactNode } from "react";
import { createPortal } from "react-dom";
import { useDetail } from "#/context/detail-context.ts";
import { useExitGhost } from "#/lib/exit-ghost.ts";

const SINK: Keyframe[] = [{ translate: "0 0" }, { translate: "0 60%" }];

/** Where the phone's frame has room for the bar: right over the small player, under the Undo card. */
export const SELECTION_BAR_SLOT_ATTRIBUTE = "data-selection-bar-slot";

/**
 * What can be done to the songs chosen on a phone, as a card over the small player. The frame
 * stacks it with what else floats there, so its buttons stay put as an Undo card comes and goes.
 * A page's is away while details cover the page.
 */
export function FloatingBar({ inPanel, children }: { inPanel: boolean; children: ReactNode }) {
	const leaving = useExitGhost(SINK);
	const covered = useDetail().view !== null && !inPanel;
	const slot = document.querySelector(`[${SELECTION_BAR_SLOT_ATTRIBUTE}]`);
	if (covered || slot === null) {
		return null;
	}
	return createPortal(
		<div ref={leaving}>
			<div
				data-exit
				className="flex animate-in items-center gap-1 rounded-2xl border border-hairline bg-well/95 py-1 pr-1 pl-4 text-sm shadow-lg backdrop-blur-md fade-in-0 slide-in-from-bottom-4 motion-pop transition-none motion-reduce:animate-none"
			>
				{children}
			</div>
		</div>,
		slot,
	);
}
