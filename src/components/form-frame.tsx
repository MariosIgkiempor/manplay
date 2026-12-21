import { type ReactNode, useContext } from "react";
import { createPortal } from "react-dom";
import { FrameFooterContext } from "#/context/frame-footer.ts";
import { PHONE_CONTROLS } from "#/lib/page-layout.ts";
import { cn } from "#/lib/utils.ts";

/** A form's name on the frame's lip above its well, with a line on what it acts on. */
export function FrameHeading({
	title,
	description,
	className,
}: {
	title: ReactNode;
	description?: ReactNode;
	className?: string;
}) {
	return (
		<div className={cn("min-w-0 px-3 pt-1.5 pb-2", className)}>
			<h2 className="truncate font-medium text-md">{title}</h2>
			{description && <p className="truncate text-muted-foreground text-xs">{description}</p>}
		</div>
	);
}

/** The place under a frame's well that a `FormFooter` inside it moves to. */
export function FrameFooterSlot({
	onSlot,
	className,
}: {
	onSlot: (el: HTMLElement | null) => void;
	className?: string;
}) {
	return <div ref={onSlot} className={cn("empty:hidden", className)} />;
}

/**
 * A form's footer: a line of status on the left (what is chosen, what went wrong), its buttons on
 * the right, the main one last. Shown under the well of the frame it is in.
 */
export function FormFooter({
	status,
	warn = false,
	children,
	className,
}: {
	/** What the choice adds up to, or why it cannot go ahead yet. */
	status?: ReactNode;
	/** The status is a problem. */
	warn?: boolean;
	children?: ReactNode;
	className?: string;
}) {
	const slot = useContext(FrameFooterContext);
	const row = (
		<div
			data-slot="form-footer"
			className={cn(
				"flex flex-wrap items-center justify-end gap-x-3 gap-y-2 px-2 pt-2 pb-1",
				className,
			)}
		>
			{status !== undefined && status !== null && status !== false && (
				<div
					className={cn(
						"min-w-40 flex-1 truncate pl-1 text-sm tabular-nums",
						// A phone has no hover to read the rest of a problem by.
						warn ? "text-destructive max-sm:whitespace-normal" : "text-muted-foreground",
					)}
				>
					{status}
				</div>
			)}
			{children && (
				<div className={cn("flex shrink-0 items-center gap-2", PHONE_CONTROLS)}>{children}</div>
			)}
		</div>
	);
	return slot ? createPortal(row, slot) : row;
}
