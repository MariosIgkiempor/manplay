import { type RefObject, useLayoutEffect, useRef } from "react";
import { type Motion, reducedMotion, TRAVEL_MOTION } from "#/lib/motion.ts";

type Pixels = number;

/** Smaller changes than this are rounding. */
const LEAST_CHANGE: Pixels = 1;

/** How far down something `height` tall is drawn, from a computed `translate` in pixels or percent. */
export function shiftDown(translate: string, height: Pixels): Pixels {
	const [, y = "0"] = translate.split(/\s+/);
	const amount = Number.parseFloat(y);
	if (!Number.isFinite(amount)) {
		return 0;
	}
	return y.endsWith("%") ? (amount / 100) * height : amount;
}

const moves = (animation: Animation) =>
	animation.effect instanceof KeyframeEffect &&
	animation.effect.getKeyframes().some((frame) => "translate" in frame);

/**
 * Glides a sheet standing on the window's foot to its new height as what it holds changes: its top
 * edge travels, where it would jump. It is moved, not resized, so a sheet that shrinks starts above
 * the foot, and needs ground of its own below it. Changed while still rising, it goes on from where
 * it is; under a finger, or making room for the keyboard, it follows those at once. `motion` is for
 * one whose content moves on another timing.
 */
export function useFootGlide(
	sheet: RefObject<HTMLElement | null>,
	open: boolean,
	motion: () => Motion = () => TRAVEL_MOTION,
) {
	const timing = useRef(motion);
	timing.current = motion;
	useLayoutEffect(() => {
		const el = sheet.current;
		if (!(el && open)) {
			return;
		}
		const roomUnder = () => getComputedStyle(el).paddingBottom;
		let height = el.offsetHeight;
		let room = roomUnder();
		const watch = new ResizeObserver(() => {
			const was = { height, room };
			height = el.offsetHeight;
			room = roomUnder();
			const held = el.style.translate !== "";
			const still = Math.abs(height - was.height) < LEAST_CHANGE;
			if (still || held || room !== was.room || reducedMotion()) {
				return;
			}
			const from = height - was.height + shiftDown(getComputedStyle(el).translate, was.height);
			for (const moving of el.getAnimations()) {
				if (moves(moving)) {
					moving.cancel();
				}
			}
			el.animate([{ translate: `0 ${from}px` }, { translate: "0 0" }], timing.current());
		});
		watch.observe(el);
		return () => watch.disconnect();
	}, [sheet, open]);
}
