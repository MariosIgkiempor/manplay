import {
	LEAVE_MOTION,
	morphMotion,
	popMotion,
	reducedMotion,
	TRAVEL_MOTION,
} from "#/lib/motion.ts";

/**
 * How a finished tutorial chapter lands: its tick springs in with a turn, sparks burst out of it
 * once it lands, and the chapter's dot in the progress row fills. Each part starts when the one
 * before it lands, so nothing is timed.
 */

type Pixels = number;

export interface Offset {
	x: Pixels;
	y: Pixels;
}

/**
 * `count` points evenly round a circle of `radius`, the first straight up, the whole ring turned
 * on by `turn` (a share of a full turn) so a second ring can sit between the first's points.
 */
export function burstOffsets(count: number, radius: Pixels, turn = 0): Offset[] {
	return Array.from({ length: count }, (_, index) => {
		const angle = (index / count + turn) * 2 * Math.PI;
		return { x: radius * Math.sin(angle), y: -radius * Math.cos(angle) };
	});
}

/** The two rings of sparks: how far each flies, as a share of the tick's width, and its turn. */
export const SPARK_RINGS = [
	{ reach: 1.2, turn: 0 },
	{ reach: 2, turn: 0.5 },
] as const;

/** How far the card jumps, and the lit control bumps, before springing back. */
export const JUMP_SCALE = "1.05";

/**
 * `element` grows a touch and springs back. Returns the grow, whose end is the peak, for what
 * should happen at it.
 */
export function jump(element: Element, peak: string = JUMP_SCALE): Animation {
	const grow = element.animate([{ scale: "1" }, { scale: peak }], {
		...TRAVEL_MOTION,
		fill: "forwards",
	});
	void grow.finished
		.then(() => {
			element.animate([{ scale: peak }, { scale: "1" }], popMotion());
			grow.cancel();
		})
		.catch(() => undefined);
	return grow;
}

export interface CelebrationParts {
	/** The card the celebration plays in: it jumps as the tick lands. */
	card: HTMLElement;
	tick: HTMLElement;
	/** Circles the tick's size, which ripple out from it. */
	ripples: readonly HTMLElement[];
	/** Sparks, one ring after the other (`SPARK_RINGS`), shared out evenly. */
	sparks: readonly HTMLElement[];
	/** The words under the tick, which rise in once it lands. */
	words: readonly HTMLElement[];
	/** The chapter's dot in the progress row, which fills last. */
	dot: HTMLElement | null;
}

const hide = (elements: readonly HTMLElement[]) => {
	for (const element of elements) {
		element.style.opacity = "0";
	}
};

/**
 * Moves `element` with `frames` on the pop spring, then fades it where it arrived. The fade
 * touches opacity only, so the arrival keeps holding the place (the browser drops a finished
 * animation once a later one covers all it moves). A spring covers most of its way early, so a
 * fade tied to the trip would be over before the eye caught it.
 */
function arriveThenFade(element: HTMLElement, frames: Keyframe[]): Promise<unknown> {
	element.style.opacity = "";
	const arriving = element.animate(frames, { ...popMotion(), fill: "forwards" });
	return arriving.finished
		.then(
			() =>
				element.animate([{ opacity: 1 }, { opacity: 0 }], {
					...LEAVE_MOTION,
					fill: "forwards",
				}).finished,
		)
		.catch(() => undefined);
}

/** Sends the sparks out in their rings from the tick's middle. */
function burst(sparks: readonly HTMLElement[], tickWidth: Pixels) {
	const perRing = Math.ceil(sparks.length / SPARK_RINGS.length);
	SPARK_RINGS.forEach((ring, ringIndex) => {
		const ringSparks = sparks.slice(ringIndex * perRing, (ringIndex + 1) * perRing);
		const offsets = burstOffsets(ringSparks.length, tickWidth * ring.reach, ring.turn);
		ringSparks.forEach((spark, index) => {
			const to = offsets[index] ?? { x: 0, y: 0 };
			void arriveThenFade(spark, [
				{ transform: "none", scale: "0.4" },
				{ transform: `translate(${to.x}px, ${to.y}px)`, scale: "1" },
			]);
		});
	});
}

/** One ripple out from the tick; the next follows as this one fades. */
function ripple(ripples: readonly HTMLElement[], index: number) {
	const circle = ripples[index];
	if (circle !== undefined) {
		void arriveThenFade(circle, [{ scale: "1" }, { scale: "2.2" }]).then(() =>
			ripple(ripples, index + 1),
		);
	}
}

/**
 * Plays the celebration: the tick springs in with a turn; as it lands the card jumps, rings
 * ripple out, the sparks burst and the words rise in; once they have, the chapter's dot fills.
 * Resolves once the words are in. With less motion everything is simply shown.
 */
export function celebrate({
	card,
	tick,
	ripples,
	sparks,
	words,
	dot,
}: CelebrationParts): Promise<void> {
	if (reducedMotion()) {
		return Promise.resolve();
	}
	hide([...sparks, ...ripples, ...words]);
	if (dot !== null) {
		dot.style.scale = "0";
	}
	const landing = tick.animate(
		[
			{ scale: "0", transform: "rotate(-135deg)" },
			{ scale: "1", transform: "none" },
		],
		morphMotion(),
	);
	return landing.finished
		.then(() => {
			jump(card);
			jump(tick, "1.15");
			ripple(ripples, 0);
			burst(sparks, tick.offsetWidth);
			const risen = words.map((word) => {
				word.style.opacity = "";
				return word.animate(
					[
						{ transform: "translateY(10px)", opacity: 0 },
						{ transform: "none", opacity: 1 },
					],
					popMotion(),
				).finished;
			});
			return Promise.all(risen);
		})
		.then(() => {
			if (dot !== null) {
				dot.style.scale = "";
				jump(dot, "1.8");
			}
		})
		.catch(() => undefined);
}

/**
 * A chapter's row on the tutorial's index turning complete: its tick spins in, then tick and row
 * give a little. Resolves once the tick has landed, for the next row to follow.
 */
export function landTick(tick: HTMLElement, row: HTMLElement): Promise<void> {
	if (reducedMotion()) {
		return Promise.resolve();
	}
	return tick
		.animate(
			[
				{ scale: "0", transform: "rotate(-135deg)" },
				{ scale: "1", transform: "none" },
			],
			morphMotion(),
		)
		.finished.then(() => {
			jump(tick, "1.3");
			jump(row, "1.02");
		});
}
