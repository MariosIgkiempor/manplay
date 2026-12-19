import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";
import { LEAVE_MOTION, reducedMotion, TRAVEL_MOTION } from "#/lib/motion.ts";
import { useEdgeBack } from "#/lib/use-edge-back.ts";
import { draggedTo, follow, snapBack, useTouchSwipe } from "#/lib/use-touch-swipe.ts";
import { cn } from "#/lib/utils.ts";

const BELOW = { translate: "0 100%" };
const IN_PLACE = { translate: "0 0" };

/**
 * Rises `el` into place, or sinks it away from wherever the finger let it go. Null when it moves
 * at once, for reduced motion.
 */
function travel(el: HTMLElement, open: boolean): Animation | null {
	const from = draggedTo(el);
	el.style.translate = "";
	if (reducedMotion()) {
		return null;
	}
	return open
		? el.animate([BELOW, IN_PLACE], TRAVEL_MOTION)
		: el.animate([{ translate: from }, BELOW], { ...LEAVE_MOTION, fill: "forwards" });
}

/** How far a sheet is pulled down for letting go to close it. */
const PULL_TO_CLOSE = 120;

/**
 * A page of its own that rises over the app, or over the part `className` puts it in, and sinks
 * away again. Pulled down, from its top or from a list at its top, it follows the finger, and
 * `onDismiss` asks for it to close. With `back`, pulled right from the screen's left edge it goes
 * back (`back.go`), to the page under it in the sheet or out of the way. What it holds stays while
 * it sinks, and `onClosed` says when it has gone.
 */
export function PhoneSheet({
	open,
	label,
	onDismiss,
	back,
	onClosed,
	className,
	children,
}: {
	open: boolean;
	label: string;
	onDismiss: () => void;
	/** What going back does, and what the sheet shows, so it comes back into place for the next. */
	back?: { go: () => void; showing: string };
	onClosed: () => void;
	className?: string;
	children: ReactNode;
}) {
	const sheet = useRef<HTMLElement>(null);
	const closed = useRef(onClosed);
	closed.current = onClosed;
	useTouchSwipe(sheet, {
		ways: ["down"],
		distance: PULL_TO_CLOSE,
		enabled: open,
		onMove: (axis, offset) => follow(sheet.current, axis, offset),
		onRelease: (verdict) => (verdict.result === "commit" ? onDismiss() : snapBack(sheet.current)),
	});
	const away = useEdgeBack(sheet, {
		enabled: open && back !== undefined,
		go: () => back?.go(),
		showing: back?.showing ?? "",
	});
	useLayoutEffect(() => {
		const el = sheet.current;
		if (!el) {
			return;
		}
		// Pulled out of sight from the edge, it has already gone.
		const motion = !open && away.current ? null : travel(el, open);
		if (!open) {
			if (motion) {
				motion.finished.then(() => closed.current()).catch(() => undefined);
			} else {
				closed.current();
			}
		}
		return () => motion?.cancel();
	}, [open, away]);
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
			<div
				aria-hidden="true"
				className="mx-auto mt-1.5 mb-0.5 h-1 w-9 shrink-0 rounded-full bg-foreground/20"
			/>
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
