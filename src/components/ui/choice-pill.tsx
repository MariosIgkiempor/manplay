import type { ComponentProps, ReactNode } from "react";
import { cn } from "#/lib/utils.ts";

/** `small` fits a sidebar row: a side that has an icon shows it alone. */
export type PillSize = "normal" | "small";
/** How the chosen side is lit: in the accent colour, or `quiet` for the side that is no news. */
export type PillTone = "accent" | "quiet";

export interface PillSide<Value extends string> {
	value: Value;
	label: string;
	icon?: ReactNode;
	hint?: string;
	tone?: PillTone;
}

/** The frame the sides sit in. */
export const pillFrame = (size: PillSize = "normal") =>
	cn(
		"m-0 inline-flex min-w-0 shrink-0 items-center rounded-lg border border-border bg-background p-0.5 dark:border-input dark:bg-input/30",
		size === "small" ? "h-6" : "h-8",
	);

/** One side of the pill, lit when it is the chosen one. */
export const pillSide = (chosen: boolean, size: PillSize = "normal", tone: PillTone = "accent") =>
	cn(
		"inline-flex h-full items-center gap-1.5 whitespace-nowrap rounded-md font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring/60 disabled:opacity-50 [&_svg]:shrink-0",
		size === "small" ? "px-1.5 text-xs [&_svg]:size-3" : "px-2.5 text-sm [&_svg]:size-3.5",
		chosen
			? tone === "accent"
				? "bg-primary/15 text-primary-ink"
				: "bg-muted text-foreground"
			: "text-muted-foreground hover:text-foreground",
	);

/**
 * One choice out of a few as a pill of named sides, the chosen one lit: who has a playlist, how
 * Perform shows its decks. Pressing the chosen side changes nothing.
 */
export function ChoicePill<Value extends string>({
	label,
	value,
	onChange,
	sides,
	size = "normal",
	disabled = false,
	className,
	...frame
}: {
	label: string;
	value: Value;
	onChange: (next: Value) => void;
	sides: readonly PillSide<Value>[];
	size?: PillSize;
	disabled?: boolean;
} & Omit<ComponentProps<"fieldset">, "onChange" | "disabled">) {
	return (
		<fieldset aria-label={label} className={cn(pillFrame(size), className)} {...frame}>
			{sides.map((side) => {
				const chosen = side.value === value;
				const iconAlone = size === "small" && side.icon !== undefined;
				return (
					<button
						key={side.value}
						type="button"
						aria-pressed={chosen}
						aria-label={iconAlone ? (side.hint ?? side.label) : undefined}
						data-hint={side.hint}
						disabled={disabled}
						onClick={() => !chosen && onChange(side.value)}
						className={pillSide(chosen, size, side.tone)}
					>
						{side.icon}
						{!iconAlone && side.label}
					</button>
				);
			})}
		</fieldset>
	);
}
