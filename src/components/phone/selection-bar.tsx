import { type ReactNode, useState } from "react";
import { createPortal } from "react-dom";
import { useExitGhost } from "#/lib/exit-ghost.ts";

const SINK: Keyframe[] = [{ translate: "0 0" }, { translate: "0 60%" }];

/**
 * What can be done to the songs chosen on a phone, as a card that floats over the foot of the
 * screen, clear of the small player. A page's belongs to the page, so it stays put as its songs
 * scroll; in a panel it keeps to the foot of the list.
 */
export function FloatingBar({ inPanel, children }: { inPanel: boolean; children: ReactNode }) {
	const leaving = useExitGhost(SINK);
	const [page] = useState(
		() => document.querySelector("[data-phone-scroller]")?.parentElement ?? null,
	);
	const pinned = !inPanel && page !== null;
	const bar = (
		<div
			ref={leaving}
			className={`${pinned ? "absolute inset-x-2" : "sticky -mx-2"} bottom-[calc(var(--phone-float,0px)+0.5rem)] z-30`}
		>
			<div
				data-exit
				className="flex animate-in items-center gap-1 rounded-2xl border border-hairline bg-well/95 py-1 pr-1 pl-4 text-sm shadow-lg backdrop-blur-md fade-in-0 slide-in-from-bottom-4 motion-pop transition-none motion-reduce:animate-none"
			>
				{children}
			</div>
		</div>
	);
	return (
		<>
			{/* The last song can scroll clear of it. */}
			<div aria-hidden="true" className="h-16" />
			{pinned ? createPortal(bar, page) : bar}
		</>
	);
}
