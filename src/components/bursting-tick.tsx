import { type ReactNode, useRef } from "react";
import type { CelebrationParts } from "#/lib/celebrate-motion.ts";
import { cn } from "#/lib/utils.ts";

/** The sparks' colours, taken round in turn. */
const SPARK_COLOURS = ["bg-primary", "bg-success", "bg-warning", "bg-move"] as const;

/** How many sparks burst out, over both rings. */
const SPARK_COUNT = 18;

/** How many rings ripple out. */
const RIPPLE_COUNT = 2;

const SIZES = {
	/** In a card: the end of a chapter. */
	card: { tick: "size-16", bigSpark: "size-2.5", smallSpark: "size-1.5" },
	/** Filling the window: going into or out of the tutorial. */
	window: { tick: "size-28", bigSpark: "size-4", smallSpark: "size-2.5" },
} as const;

/** The elements a celebration moves, gathered as they render (`celebrate`). */
export function useCelebrationParts() {
	const card = useRef<HTMLDivElement>(null);
	const tick = useRef<HTMLDivElement>(null);
	const ripples = useRef<(HTMLElement | null)[]>([]);
	const sparks = useRef<(HTMLElement | null)[]>([]);
	const words = useRef<(HTMLElement | null)[]>([]);
	const dot = useRef<HTMLSpanElement>(null);
	const collect =
		(into: { current: (HTMLElement | null)[] }, index: number) => (element: HTMLElement | null) => {
			into.current[index] = element;
		};
	const present = (elements: readonly (HTMLElement | null)[]) =>
		elements.filter((element): element is HTMLElement => element !== null);
	/** Everything gathered, once the card and tick have rendered. */
	const parts = (): CelebrationParts | null =>
		card.current === null || tick.current === null
			? null
			: {
					card: card.current,
					tick: tick.current,
					ripples: present(ripples.current),
					sparks: present(sparks.current),
					words: present(words.current),
					dot: dot.current,
				};
	return { card, tick, ripples, sparks, words, dot, collect, parts };
}

export type CelebrationRefs = ReturnType<typeof useCelebrationParts>;

/** A round badge with the ripples and sparks that burst out of it as it lands. */
export function BurstingTick({
	refs,
	size,
	children,
}: {
	refs: CelebrationRefs;
	size: keyof typeof SIZES;
	children: ReactNode;
}) {
	const sizes = SIZES[size];
	return (
		<div className="relative grid place-items-center">
			{Array.from({ length: RIPPLE_COUNT }, (_, index) => (
				<span
					// biome-ignore lint/suspicious/noArrayIndexKey: the ripples are identical and never move
					key={index}
					ref={refs.collect(refs.ripples, index)}
					className={cn("absolute rounded-full border-2 border-primary", sizes.tick)}
				/>
			))}
			{Array.from({ length: SPARK_COUNT }, (_, index) => (
				<span
					// biome-ignore lint/suspicious/noArrayIndexKey: the sparks are identical but for colour and never move
					key={index}
					ref={refs.collect(refs.sparks, index)}
					className={cn(
						"absolute rounded-full",
						index % 3 === 0 ? sizes.bigSpark : sizes.smallSpark,
						SPARK_COLOURS[index % SPARK_COLOURS.length],
					)}
				/>
			))}
			<div
				ref={refs.tick}
				className={cn(
					"relative grid place-items-center rounded-full bg-primary text-primary-foreground shadow-lg",
					sizes.tick,
				)}
			>
				{children}
			</div>
		</div>
	);
}
