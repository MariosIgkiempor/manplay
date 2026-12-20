import {
	type ReactNode,
	type RefObject,
	useEffect,
	useLayoutEffect,
	useRef,
	useState,
} from "react";
import { LEAVE_MOTION, reducedMotion, TRAVEL_MOTION } from "#/lib/motion.ts";
import { draggedTo, follow, snapBack, useTouchSwipe } from "#/lib/use-touch-swipe.ts";
import { cn } from "#/lib/utils.ts";

const BELOW = { translate: "0 100%" };
const IN_PLACE = { translate: "0 0" };

/** How far a sheet is pulled down for letting go to close it, or up for it to open. */
export const PULL_SHEET = 120;

/** Where a finger holds a sheet, and how much of it shows. */
const heldAt = (el: HTMLElement): Keyframe => {
	const { opacity } = getComputedStyle(el);
	return { translate: draggedTo(el), opacity };
};

function stopMoving(el: HTMLElement) {
	for (const motion of el.getAnimations()) {
		motion.cancel();
	}
}

function letGoOf(el: HTMLElement) {
	el.style.translate = "";
	el.style.opacity = "";
}

/**
 * Rises `el` into place, from below or from where a finger has raised it, or sinks it away from
 * wherever the finger let it go. Null when it moves at once, for reduced motion.
 */
function travel(el: HTMLElement, open: boolean): Animation | null {
	const held = heldAt(el);
	const raised = el.style.translate !== "";
	letGoOf(el);
	stopMoving(el);
	if (reducedMotion()) {
		return null;
	}
	return open
		? el.animate([raised ? held : BELOW, { ...IN_PLACE, opacity: 1 }], TRAVEL_MOTION)
		: el.animate([held, BELOW], { ...LEAVE_MOTION, fill: "forwards" });
}

type Pixels = number;

/** Over this much of the way up, a sheet goes from unseen to solid behind what it rises out of. */
const SHOWN_AFTER: Pixels = 56;
/** By this much of the way up, what it rises out of has faded into it. */
const GONE_AFTER: Pixels = 260;

/** How faded what a sheet rises out of is, pulled `by` pixels up. Whole for as long as it is small. */
const barOpacity = (by: Pixels) => {
	const left = (GONE_AFTER - by) / (GONE_AFTER - SHOWN_AFTER);
	return String(Math.max(0, Math.min(1, left)));
};

/**
 * Holds `sheet` `by` pixels up out of `bar`, whose place is `from` pixels down: the bar rides on
 * the sheet's top edge and fades into it, so the two are one thing under the finger.
 */
export function raiseSheet(sheet: HTMLElement, bar: HTMLElement, from: Pixels, by: Pixels) {
	stopMoving(sheet);
	stopMoving(bar);
	sheet.style.translate = `0 ${Math.max(0, from - by)}px`;
	sheet.style.opacity = String(Math.min(1, by / SHOWN_AFTER));
	bar.style.translate = `0 ${-Math.min(by, from)}px`;
	bar.style.opacity = barOpacity(by);
}

/** Lets `bar` go: on up with its sheet, or back to its place. */
export function letGoOfBar(bar: HTMLElement, from: Pixels, up: boolean) {
	const held = heldAt(bar);
	letGoOf(bar);
	stopMoving(bar);
	if (!reducedMotion()) {
		const to = up ? { translate: `0 ${-from}px`, opacity: 0 } : { ...IN_PLACE, opacity: 1 };
		bar.animate([held, to], TRAVEL_MOTION);
	}
}

/** Takes a raised sheet back into what it rose out of, whose top is at `to`. */
export function lowerSheet(el: HTMLElement, to: Pixels): Promise<unknown> {
	const held = heldAt(el);
	if (reducedMotion()) {
		return Promise.resolve();
	}
	return el.animate([held, { translate: `0 ${to}px`, opacity: 0 }], {
		...TRAVEL_MOTION,
		fill: "forwards",
	}).finished;
}

/**
 * A page of its own that rises over the app, or over the part `className` puts it in, and sinks
 * away again. Pulled down, from its top or from a list at its top, it follows the finger, and
 * `onDismiss` asks for it to close. What it holds stays while it sinks, and `onClosed` says when it
 * has gone. The keyboard never covers its foot.
 */
export function PhoneSheet({
	open,
	label,
	onDismiss,
	onClosed,
	raising = false,
	sheetRef,
	className,
	children,
}: {
	open: boolean;
	label: string;
	onDismiss: () => void;
	onClosed: () => void;
	/** A finger is pulling it up: whoever follows that finger moves it (`raiseSheet`). */
	raising?: boolean;
	sheetRef?: RefObject<HTMLElement | null>;
	className?: string;
	children: ReactNode;
}) {
	const own = useRef<HTMLElement>(null);
	const sheet = sheetRef ?? own;
	const closed = useRef(onClosed);
	closed.current = onClosed;
	useTouchSwipe(sheet, {
		ways: ["down"],
		distance: PULL_SHEET,
		enabled: open,
		onMove: (axis, offset) => follow(sheet.current, axis, offset),
		onRelease: (verdict) => (verdict.result === "commit" ? onDismiss() : snapBack(sheet.current)),
	});
	useLayoutEffect(() => {
		const el = sheet.current;
		if (!el || raising) {
			return;
		}
		const motion = travel(el, open);
		if (!open) {
			if (motion) {
				motion.finished.then(() => closed.current()).catch(() => undefined);
			} else {
				closed.current();
			}
		}
		return () => motion?.cancel();
	}, [open, raising, sheet]);
	useEffect(() => {
		if (open) {
			sheet.current?.focus({ preventScroll: true });
		}
	}, [open, sheet]);
	return (
		<section
			ref={sheet}
			aria-label={label}
			tabIndex={-1}
			inert={!open}
			className={cn(
				"fixed inset-0 z-40 flex flex-col bg-background pt-[env(safe-area-inset-top)] pb-[var(--keyboard,0px)] outline-none",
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
