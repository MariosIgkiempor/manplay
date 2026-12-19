import { type ReactNode, useContext } from "react";
import { createPortal } from "react-dom";
import { FrameFooterContext } from "#/context/frame-footer.ts";
import { cn } from "#/lib/utils.ts";

/** Where a sync screen is shown: the slide-over, or a destination's own page. */
export type SyncShellVariant = "drawer" | "page";

/**
 * The frame of every sync screen: its content, and a footer whose buttons stay in view. Inside a
 * frame that offers a place under its well (a `Screen`, a `GrowCard`), the footer goes there, as a
 * `FormFooter` does; elsewhere it is pinned to the bottom of the content, edge to edge. `drawer` is
 * the slide-over, which scrolls the content itself. `page` is a destination's page, which scrolls
 * with the well; its rows line up with the well's sides (`--diff-inset`, as `PAGE_SIDES`).
 */
export function SyncShell({
	variant,
	footer,
	children,
}: {
	variant: SyncShellVariant;
	footer?: ReactNode;
	children: ReactNode;
}) {
	const slot = useContext(FrameFooterContext);
	return (
		<div
			className={cn(
				"@container flex flex-col",
				variant === "page"
					? "flex-1 [--diff-inset:1rem] sm:[--diff-inset:1.25rem]"
					: "h-full min-h-0 [--diff-inset:1rem]",
			)}
		>
			<div
				className={cn(
					"flex-1",
					variant === "drawer" && "min-h-0 overflow-y-auto overscroll-contain",
				)}
			>
				{children}
			</div>
			{footer &&
				(slot ? (
					createPortal(<div className="space-y-2 px-2 pt-2 pb-1">{footer}</div>, slot)
				) : (
					<div
						className={cn(
							"sticky bottom-0 z-30 shrink-0 space-y-2 border-hairline border-t px-[var(--diff-inset)] py-2.5",
							variant === "page" ? "bg-well" : "bg-background",
						)}
					>
						{footer}
					</div>
				))}
		</div>
	);
}
