import { cn } from "#/lib/utils.ts";

/**
 * The mark: the 8 of dubpl8, two records stacked and seen from above. Always one colour: the
 * plates take the text colour and the labels the page's, so it is light on dark and black on
 * light, and never takes the accent.
 */
export function BrandMark({ className }: { className?: string }) {
	return (
		<svg viewBox="0 0 92 128" aria-hidden="true" className={cn("h-[0.8em] w-auto", className)}>
			<Plate cy={33} radius={31} groove={22} label={11} />
			<Plate cy={92} radius={35} groove={26} label={13} />
		</svg>
	);
}

function Plate({
	cy,
	radius,
	groove,
	label,
}: {
	cy: number;
	radius: number;
	groove: number;
	label: number;
}) {
	return (
		<>
			<circle cx={46} cy={cy} r={radius} fill="currentColor" />
			<circle
				cx={46}
				cy={cy}
				r={groove}
				fill="none"
				stroke="var(--canvas)"
				strokeOpacity={0.2}
				strokeWidth={1.5}
			/>
			<circle cx={46} cy={cy} r={label} fill="var(--canvas)" />
			<circle cx={46} cy={cy} r={2.5} fill="currentColor" />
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
