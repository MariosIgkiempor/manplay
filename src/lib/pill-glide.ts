import { type RefObject, useLayoutEffect, useRef } from "react";
import { type DrawnBox, type LaidOutSize, scaleOf } from "#/lib/drawn-scale.ts";
import { morphMotion, reducedMotion, tripMotion } from "#/lib/motion.ts";

/** On a side's light, naming the side. */
export const PILL_LIGHT_ATTRIBUTE = "data-pill-light";

/** How a light is moved and stretched to be drawn over another one's box. */
export interface LightShift {
	x: number;
	y: number;
	scaleX: number;
	scaleY: number;
}

/**
 * What draws a light laid out `size` big, and drawn at `to`, over `from`. The two differ in size
 * while what holds the pill is itself drawn at another, as a card growing open is.
 */
export function shiftOnto(from: DrawnBox, to: DrawnBox, size: LaidOutSize): LightShift {
	return {
		x: (from.left - to.left) / scaleOf(to.width, size.width),
		y: (from.top - to.top) / scaleOf(to.height, size.height),
		scaleX: to.width === 0 ? 1 : from.width / to.width,
		scaleY: to.height === 0 ? 1 : from.height / to.height,
	};
}

/**
 * Glides the lit side's light from the side that was lit, as the sidebar's highlight glides
 * between rows. Every side keeps a light of its own, laid out by the side, so a pill that changes
 * size or sides is right without being measured; turned back midway, it leaves from where it is.
 */
export function usePillGlide(pill: RefObject<HTMLElement | null>, lit: string) {
	const last = useRef(lit);
	useLayoutEffect(() => {
		const was = last.current;
		last.current = lit;
		if (was === lit || !pill.current) {
			return;
		}
		const lights = [...pill.current.querySelectorAll<HTMLElement>(`[${PILL_LIGHT_ATTRIBUTE}]`)];
		const lightOf = (side: string) =>
			lights.find((one) => one.getAttribute(PILL_LIGHT_ATTRIBUTE) === side);
		const from = lightOf(was)?.getBoundingClientRect();
		for (const light of lights) {
			for (const running of light.getAnimations()) {
				running.cancel();
			}
		}
		const light = lightOf(lit);
		if (!(light && from) || from.width === 0 || reducedMotion()) {
			return;
		}
		const { x, y, scaleX, scaleY } = shiftOnto(from, light.getBoundingClientRect(), {
			width: light.offsetWidth,
			height: light.offsetHeight,
		});
		light.animate(
			[{ translate: `${x}px ${y}px` }, { translate: "0 0" }],
			tripMotion(Math.hypot(x, y)),
		);
		light.animate([{ scale: `${scaleX} ${scaleY}` }, { scale: "1 1" }], morphMotion());
	}, [pill, lit]);
}
