import { cn } from "#/lib/utils.ts";

/**
 * The mark: the 8 of dubpl8, two records stacked and seen from above. The top record lies on the
 * bottom one with a rim of the page between them, so the 8 reads as two records and not as one
 * shape. Always one colour: the plates take the text colour and the labels, grooves and the
 * light on the vinyl take the page's, so it is light on dark and black on light, and never takes
 * the accent.
 */
export function BrandMark({ className }: { className?: string }) {
	return (
		<svg viewBox="0 -2 92 131" aria-hidden="true" className={cn("h-[0.8em] w-auto", className)}>
			<Plate cy={92} radius={35} />
			<circle cx={46} cy={33} r={34.2} fill="var(--canvas)" />
			<Plate cy={33} radius={31} />
		</svg>
	);
}

/** Where the light catches the grooves: two wedges on opposite sides, as under a lamp. */
const SHEEN: readonly (readonly [number, number])[] = [
	[-2.4, -1.75],
	[0.74, 1.39],
];

function Plate({ cy, radius }: { cy: number; radius: number }) {
	const label = radius * 0.36;
	const outer = radius * 0.95;
	const inner = label * 1.15;
	const point = (r: number, angle: number) =>
		`${(46 + r * Math.cos(angle)).toFixed(2)} ${(cy + r * Math.sin(angle)).toFixed(2)}`;
	return (
		<>
			<circle cx={46} cy={cy} r={radius} fill="currentColor" />
			{[0.82, 0.64].map((share) => (
				<circle
					key={share}
					cx={46}
					cy={cy}
					r={radius * share}
					fill="none"
					stroke="var(--canvas)"
					strokeOpacity={0.32}
					strokeWidth={1.6}
				/>
			))}
			{SHEEN.map(([from, to]) => (
				<path
					key={from}
					d={`M${point(outer, from)} A${outer} ${outer} 0 0 1 ${point(outer, to)} L${point(inner, to)} A${inner} ${inner} 0 0 0 ${point(inner, from)}Z`}
					fill="var(--canvas)"
					fillOpacity={0.16}
				/>
			))}
			<circle cx={46} cy={cy} r={label} fill="var(--canvas)" />
			<circle cx={46} cy={cy} r={2.6} fill="currentColor" />
		</>
	);
}

/** The name as it is set everywhere: lowercase, wide and heavy, with the mark as its 8. */
export function Wordmark({ className }: { className?: string }) {
	return (
		<span
			className={cn(
				"inline-block whitespace-nowrap font-extrabold leading-none tracking-[-0.04em] [font-stretch:125%]",
				className,
			)}
		>
			dubpl
			<BrandMark className="ml-[0.02em] inline-block h-[0.74em] align-baseline" />
		</span>
	);
}
