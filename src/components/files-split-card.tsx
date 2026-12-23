import type { ReactNode } from "react";
import { createPortal } from "react-dom";
import { ResizeHandle } from "#/components/resize-handle.tsx";
import { useDetail } from "#/context/detail-context.ts";
import { useSplitSlot } from "#/context/split-slot.ts";
import { SCREEN_FRAME } from "#/lib/page-layout.ts";
import { PAGE_MOTION_ATTRIBUTE } from "#/lib/page-transition.ts";
import { usePaneWidth } from "#/lib/use-pane-width.ts";
import { cn } from "#/lib/utils.ts";

const INITIAL = 520;
const MIN = 320;
/** Leaves the page's own pane at least this much room. */
const PAGE_ROOM = 420;

/**
 * The Files page's second pane, in a card of its own beside the page's card. Drag the gap on its
 * left to resize it; double-click the gap for the starting width. While the side panel is open the
 * two panes share what room is left equally, and the width chosen comes back once it closes.
 */
export function FilesSplitCard({ children }: { children: ReactNode }) {
	const slot = useSplitSlot();
	const sharing = useDetail().view !== null;
	const [width, setWidth] = usePaneWidth({
		key: "manplay.files-split-width",
		initial: INITIAL,
		min: MIN,
		max: () => window.innerWidth - PAGE_ROOM,
	});
	if (!slot) {
		return null;
	}
	return createPortal(
		<section
			aria-label="Second pane"
			{...{ [PAGE_MOTION_ATTRIBUTE]: "pane" }}
			style={sharing ? undefined : { width }}
			className={cn(
				SCREEN_FRAME,
				// Arrives the same way as the page beside it (`page-transition.ts`).
				"relative flex flex-col [view-transition-name:pane]",
				// flex-1 is a zero basis, as the page's card has: the two come out the same width.
				sharing ? "min-w-0 flex-1" : "max-w-[60%] shrink-0",
			)}
		>
			{!sharing && (
				// From the card's outer edge: the handle would start inside its border.
				<div className="absolute inset-y-0 -left-px">
					<ResizeHandle
						edge="left"
						inGap
						width={width}
						min={MIN}
						label="Resize second pane"
						onWidth={setWidth}
						onDoubleClick={() => setWidth(INITIAL)}
					/>
				</div>
			)}
			<div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-[inherit]">
				{children}
			</div>
		</section>,
		slot,
	);
}
