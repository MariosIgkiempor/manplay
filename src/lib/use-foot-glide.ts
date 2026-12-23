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

/** How something on a foot glides. */
export interface FootGlideOptions {
	/** For one whose content moves on another timing. */
	motion?: () => Motion;
	/** Where its top is laid out, for one whose foot may move too; its foot stays when not given. */
	top?: () => Pixels;
}

/**
 * How far below its place the top of something starts, to be drawn where it was: `rose` as it was
 * read, held to what growing by `grew` can have moved it. Any more is something else moving it.
 */
export function startOfGlide(rose: Pixels, grew: Pixels): Pixels {
	return Math.max(Math.min(0, grew), Math.min(Math.max(0, grew), rose));
}

/**
 * Glides `el`, which stands on its foot (a sheet on the window's), to its new height as what it
 * holds changes: its top edge travels, where it would jump. It is moved, not resized, so one that
 * shrinks starts above the foot, and needs ground of its own below it. Changed while still rising,
 * it goes on from where it is; under a finger, or making room for the keyboard, it follows those at
 * once. Returns what stops it.
 */
export function glideOnFoot(
	el: HTMLElement,
	{ motion = () => TRAVEL_MOTION, top = () => -el.offsetHeight }: FootGlideOptions = {},
): () => void {
	const roomUnder = () => getComputedStyle(el).paddingBottom;
	let height = el.offsetHeight;
	let topAt = top();
	let room = roomUnder();
	const watch = new ResizeObserver(() => {
		const was = { height, topAt, room };
		height = el.offsetHeight;
		topAt = top();
		room = roomUnder();
		const held = el.style.translate !== "";
		const still = Math.abs(height - was.height) < LEAST_CHANGE;
		if (still || held || room !== was.room || reducedMotion()) {
			return;
		}
		const from =
			startOfGlide(was.topAt - topAt, height - was.height) +
			shiftDown(getComputedStyle(el).translate, was.height);
		if (Math.abs(from) < LEAST_CHANGE) {
			return;
		}
		for (const moving of el.getAnimations()) {
			if (moves(moving)) {
				moving.cancel();
			}
		}
		el.animate([{ translate: `0 ${from}px` }, { translate: "0 0" }], motion());
	});
	watch.observe(el);
	return () => watch.disconnect();
}

/** `glideOnFoot` for as long as `sheet` is open. */
export function useFootGlide(
	sheet: RefObject<HTMLElement | null>,
	open: boolean,
	options?: FootGlideOptions,
) {
	const latest = useRef(options);
	useLayoutEffect(
		() => (sheet.current && open ? glideOnFoot(sheet.current, latest.current) : undefined),
		[sheet, open],
	);
}
