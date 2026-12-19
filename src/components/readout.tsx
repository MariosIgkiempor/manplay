import type { ReactNode } from "react";
import { PAGE_SIDES } from "#/lib/page-layout.ts";
import { cn } from "#/lib/utils.ts";

/** The colour a figure takes when it says something: healthy, waiting for the person, failed. */
export type ReadoutTone = "ok" | "warn" | "bad";

const TONE_TEXT: Record<ReadoutTone, string> = {
	ok: "text-success",
	warn: "text-warning",
	bad: "text-destructive",
};

const TONE_FILL: Record<ReadoutTone, string> = {
	ok: "bg-success",
	warn: "bg-warning",
	bad: "bg-destructive",
};

/**
 * The row of large figures a status page opens with, across the top of its well. Figures share
 * the width and wrap onto a second row in a narrow well, split by hairlines either way.
 */
export function Readout({ label, children }: { label: string; children: ReactNode }) {
	return (
		<section
			aria-label={label}
			className="flex shrink-0 flex-wrap overflow-hidden border-hairline border-b"
		>
			{children}
		</section>
	);
}

/** One figure in a `Readout`: the value large in the mono face, what it counts under it. */
export function ReadoutFigure({
	value,
	of,
	label,
	tone,
	hint,
	wide = false,
	children,
}: {
	value: ReactNode;
	/** A smaller part after the value, such as the total in `102/114`. */
	of?: ReactNode;
	label: ReactNode;
	tone?: ReadoutTone | undefined;
	/** The figure in words, on hover. */
	hint?: string | undefined;
	/** Takes twice the room, for a figure with a bar under it. */
	wide?: boolean;
	/** Drawn under the label: a meter or a bar. */
	children?: ReactNode;
}) {
	return (
		// Each figure draws its left and top hairlines a pixel outside itself, and the row clips the
		// ones at its edges, so only the lines between figures show however they wrap.
		<div
			data-hint={hint}
			className={cn(
				PAGE_SIDES,
				"-mt-px -ml-px min-w-0 border-hairline border-t border-l py-3.5",
				wide ? "flex-[2_1_15rem]" : "flex-[1_1_8rem]",
			)}
		>
			<p
				className={cn(
					"truncate font-mono font-semibold text-2xl leading-tight tabular-nums",
					tone && TONE_TEXT[tone],
				)}
			>
				{value}
				{of !== undefined && (
					<span className="font-normal text-muted-foreground text-sm">{of}</span>
				)}
			</p>
			<p className="text-pretty text-muted-foreground text-xs">{label}</p>
			{children}
		</div>
	);
}

/** How much of a whole is done, as a thin bar under a figure. */
export function Meter({ share, tone = "ok" }: { share: number; tone?: ReadoutTone }) {
	const clamped = Math.min(1, Math.max(0, share));
	return (
		<div aria-hidden="true" className="mt-2 h-[3px] overflow-hidden rounded-full bg-muted">
			<div
				className={cn("h-full w-full origin-left", TONE_FILL[tone])}
				style={{ scale: `${clamped} 1` }}
			/>
		</div>
	);
}

/** One part of a `SplitBar`: its size, its colour, and what it is in the legend. */
export interface BarPart {
	size: number;
	/** A background class, such as `bg-primary`. */
	fill: string;
	/** The legend's words for it, such as "songs 18.1 GB". */
	label: ReactNode;
	/** Its legend in a tone, when the part says something (more than fits). */
	tone?: ReadoutTone | undefined;
}

/** A whole split into parts in order, the rest left empty, with a legend under it. */
export function SplitBar({ total, parts }: { total: number; parts: readonly BarPart[] }) {
	const shown = parts.filter((part) => part.size > 0);
	return (
		<>
			<div aria-hidden="true" className="mt-2.5 flex h-2.5 overflow-hidden rounded-full bg-muted">
				{shown.map((part) => (
					<div
						key={part.fill}
						className={cn("h-full shrink-0", part.fill)}
						style={{ width: `${total > 0 ? Math.min(100, (part.size / total) * 100) : 0}%` }}
					/>
				))}
			</div>
			<ul className="mt-1.5 flex flex-wrap gap-x-4 gap-y-0.5 font-mono text-[0.6875rem] text-muted-foreground tabular-nums">
				{shown.map((part) => (
					<li
						key={part.fill}
						className={cn("flex items-center gap-1.5", part.tone && TONE_TEXT[part.tone])}
					>
						<span aria-hidden="true" className={cn("size-2 shrink-0 rounded-[2px]", part.fill)} />
						{part.label}
					</li>
				))}
			</ul>
		</>
	);
}

/** One day in `DayBars`. */
export interface DayBar {
	/** Unix seconds at the start of the day, as the key. */
	day: number;
	/** How tall its bar is, against the tallest day. */
	value: number;
	tone?: ReadoutTone | undefined;
	/** The day and its figure in words, on hover. */
	hint: string;
	/** False for a day nothing is known about: no bar, not even the stub of an empty day. */
	known?: boolean;
}

/**
 * A bar per day, the oldest on the left, under a readout: a title on the left and what a bar
 * counts on the right.
 */
export function DayBars({
	title,
	legend,
	days,
}: {
	title: string;
	legend: ReactNode;
	days: readonly DayBar[];
}) {
	const tallest = Math.max(1, ...days.map((d) => d.value));
	return (
		<section aria-label={title} className="border-hairline border-b">
			<div className={cn(PAGE_SIDES, "flex items-baseline justify-between gap-4 pt-3.5 pb-2")}>
				<h3 className="font-mono text-[0.6875rem] text-primary uppercase tracking-[0.12em]">
					{title}
				</h3>
				<p className="truncate font-mono text-[0.6875rem] text-muted-foreground">{legend}</p>
			</div>
			<div className={cn(PAGE_SIDES, "flex h-14 items-end gap-[3px] pb-3.5")}>
				{days.map((d) => (
					<div key={d.day} data-hint={d.hint} className="flex h-full min-w-0 flex-1 items-end">
						{d.known !== false && (
							<div
								className={cn(
									"w-full rounded-t-[2px]",
									d.value > 0 ? cn(TONE_FILL[d.tone ?? "ok"], "opacity-75") : "bg-hairline",
								)}
								// An empty day keeps a stub, so the days still read as a row.
								style={{
									height: d.value > 0 ? `${Math.max(8, (d.value / tallest) * 100)}%` : "2px",
								}}
							/>
						)}
					</div>
				))}
			</div>
		</section>
	);
}
