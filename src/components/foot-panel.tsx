import { type ReactNode, useLayoutEffect, useRef } from "react";
import { popMotion, reducedMotion } from "#/lib/motion.ts";
import { useFootPresence } from "#/lib/use-foot-presence.ts";
import { cn } from "#/lib/utils.ts";

type Pixels = number;

/**
 * The panels stacked over the player bar. They rise from behind the bar and sink back behind it,
 * so the stack is cut off at its own foot.
 */
export function FootPanels({ children, ...props }: { children: ReactNode }) {
	return (
		<div
			{...props}
			className="relative shrink-0 pr-2 [clip-path:inset(-100vh_0_0_0)] has-[>[data-open]]:pb-2"
		>
			{children}
		</div>
	);
}

/** Where a panel is laid out, from below: panels stand on what is under them. */
interface Standing {
	/** The stack's foot above the window's: the bar under it is lower while a panel is open. */
	stack: Pixels;
	/** The panel's own foot above the window's. */
	panel: Pixels;
	/** How far down from there it is drawn, by a motion still running. */
	shift: Pixels;
}

function standingOf(panel: HTMLElement): Standing {
	const box = panel.offsetParent?.getBoundingClientRect() ?? new DOMRect();
	const stack = window.innerHeight - box.bottom;
	return {
		stack,
		panel: stack + box.height - panel.offsetTop - panel.offsetHeight,
		shift: panel.getBoundingClientRect().top - box.top - panel.offsetTop,
	};
}

/**
 * One panel of `FootPanels`: open while it is given something to show. It rises as it opens and
 * sinks as it closes, and moves up or down as one under it opens or closes.
 */
export function FootPanel({ children }: { children: ReactNode | null }) {
	const open = children !== null;
	const panel = useRef<HTMLDivElement>(null);
	// Kept while it sinks, once there is nothing more to show in it.
	const last = useRef(children);
	if (open) {
		last.current = children;
	}
	const standing = useRef<Standing | null>(null);
	// Before the panel's own coming and going, whose motion would be in the way of measuring.
	useLayoutEffect(() => {
		const el = panel.current;
		const was = standing.current;
		if (el === null) {
			standing.current = null;
			return;
		}
		if (!open) {
			// Out of the layout, it stays where it stood.
			el.style.bottom = was ? `${was.panel - standingOf(el).stack}px` : "0";
			return;
		}
		el.style.removeProperty("bottom");
		const now = standingOf(el);
		standing.current = now;
		const moved = was === null ? 0 : now.panel - was.panel;
		if (moved !== 0 && !reducedMotion()) {
			const from = { translate: `0 ${moved + now.shift}px` };
			el.animate([from, { translate: "0 0" }], popMotion());
		}
	});
	const leaving = useFootPresence(open, panel);
	if (!(open || leaving)) {
		return null;
	}
	return (
		<div
			ref={panel}
			inert={!open}
			data-open={open ? "" : undefined}
			className={cn("relative", leaving && "absolute inset-x-0 mr-2")}
		>
			{last.current}
		</div>
	);
}
