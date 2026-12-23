import type { ComponentProps, ReactNode } from "react";
import { useListMotion } from "#/lib/list-motion.ts";
import { cn } from "#/lib/utils.ts";

/** A chip the size a finger needs, for tags on a phone. */
export const CHIP =
	"press-squash touch-target flex min-h-9 shrink-0 items-center gap-1.5 rounded-full px-3.5 text-[0.84375rem] outline-none focus-visible:ring-2 focus-visible:ring-ring/60 [&_svg]:size-3.5";
/** How a chip looks while what it stands for is on, and while it is not. */
export const CHIP_ON = "bg-primary text-primary-foreground";
export const CHIP_OFF = "bg-foreground/[0.06] text-foreground";

/** A tag's subtags as one row of chips, however many there are, running off the screen's edge. */
export function SubtagChips({ children }: { children: ReactNode }) {
	const moveChips = useListMotion();
	return (
		<nav
			ref={moveChips}
			aria-label="Subtags"
			className="-mx-4 -my-1 flex gap-2 overflow-x-auto px-4 py-1 no-scrollbar"
		>
			{children}
		</nav>
	);
}

/** A tag as a chip on a phone: lit while `on`, pressed to turn it on or off. */
export function TagChip({
	on,
	className,
	...props
}: Omit<ComponentProps<"button">, "type"> & { on: boolean }) {
	return (
		<button
			{...props}
			type="button"
			aria-pressed={on}
			className={cn(CHIP, on ? CHIP_ON : CHIP_OFF, className)}
		/>
	);
}
