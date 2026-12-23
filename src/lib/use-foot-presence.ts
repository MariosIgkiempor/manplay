import { type RefObject, useLayoutEffect, useRef, useState } from "react";
import { LEAVE_MOTION, popMotion, reducedMotion } from "#/lib/motion.ts";

/** How far something at the window's foot sinks as it leaves, in pixels, while it fades. */
const SINK_PX = 24;

/** How it is drawn as a motion of its own is cut short, for the next one to start from. */
interface Drawn {
	translate: string;
	opacity: string;
}

const BELOW: Drawn = { translate: "0 100%", opacity: "0" };
const IN_PLACE: Drawn = { translate: "0 0", opacity: "1" };

/**
 * Brings a part at the window's foot (the player, what opens over it) up into its place as it
 * opens, and lets it sink and fade as it closes. The pages take or give back its room at once, in
 * one layout, instead of reflowing every frame of a height animation. True while it leaves: it
 * then lies over the page's foot, out of the layout, and is let go once it has faded.
 */
export function useFootPresence(open: boolean, part: RefObject<HTMLElement | null>): boolean {
	const [wasOpen, setWasOpen] = useState(open);
	const [leaving, setLeaving] = useState(false);
	if (wasOpen !== open) {
		setWasOpen(open);
		setLeaving(!(open || reducedMotion()));
	}
	const drawnOpen = useRef(open);
	const cutShort = useRef<Drawn | null>(null);
	useLayoutEffect(() => {
		const el = part.current;
		const changed = drawnOpen.current !== open;
		drawnOpen.current = open;
		const from = cutShort.current;
		cutShort.current = null;
		if (!(el && changed) || reducedMotion()) {
			return;
		}
		const motion = open
			? el.animate([{ ...(from ?? BELOW) }, { ...IN_PLACE }], popMotion())
			: el.animate([{ ...(from ?? IN_PLACE) }, { translate: `0 ${SINK_PX}px`, opacity: 0 }], {
					...LEAVE_MOTION,
					fill: "forwards",
				});
		if (!open) {
			motion.finished.then(
				() => setLeaving(false),
				() => undefined,
			);
		}
		return () => {
			if (motion.playState === "running") {
				const { translate, opacity } = getComputedStyle(el);
				cutShort.current = { translate: translate === "none" ? "0 0" : translate, opacity };
			}
			motion.cancel();
		};
	}, [open, part]);
	return leaving;
}
