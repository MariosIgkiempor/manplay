import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";
import { LEAVE_MOTION, reducedMotion, TRAVEL_MOTION } from "#/lib/motion.ts";
import { cn } from "#/lib/utils.ts";

const BELOW = { translate: "0 100%" };
const IN_PLACE = { translate: "0 0" };

/**
 * A page of its own that rises over the app, or over the part `className` puts it in, and sinks
 * away again. What it holds stays while
 * it sinks, and `onClosed` says when it has gone.
 */
export function PhoneSheet({
	open,
	label,
	onClosed,
	className,
	children,
}: {
	open: boolean;
	label: string;
	onClosed: () => void;
	className?: string;
	children: ReactNode;
}) {
	const sheet = useRef<HTMLElement>(null);
	const closed = useRef(onClosed);
	closed.current = onClosed;
	useLayoutEffect(() => {
		const el = sheet.current;
		if (!el) {
			return;
		}
		if (reducedMotion()) {
			if (!open) {
				closed.current();
			}
			return;
		}
		const motion = open
			? el.animate([BELOW, IN_PLACE], TRAVEL_MOTION)
			: el.animate([IN_PLACE, BELOW], { ...LEAVE_MOTION, fill: "forwards" });
		if (!open) {
			motion.finished.then(() => closed.current()).catch(() => undefined);
		}
		return () => motion.cancel();
	}, [open]);
	useEffect(() => {
		if (open) {
			sheet.current?.focus({ preventScroll: true });
		}
	}, [open]);
	return (
		<section
			ref={sheet}
			aria-label={label}
			tabIndex={-1}
			inert={!open}
			className={cn(
				"fixed inset-0 z-40 flex flex-col bg-background pt-[env(safe-area-inset-top)] outline-none",
				className,
			)}
		>
			{children}
		</section>
	);
}

/** Whether a sheet is drawn: from when it opens until it has sunk away. */
export function useSheetPresence(open: boolean) {
	const [drawn, setDrawn] = useState(open);
	if (open && !drawn) {
		setDrawn(true);
	}
	return { drawn: open || drawn, gone: () => setDrawn(false) };
}
