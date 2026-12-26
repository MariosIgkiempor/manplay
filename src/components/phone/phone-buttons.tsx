import { ChevronLeft } from "lucide-react";
import type { ComponentProps, ReactNode } from "react";
import type { TourTarget } from "#/lib/tutorial-script.ts";
import { cn } from "#/lib/utils.ts";

/** The way back on a phone, in a nav bar or a sheet: a chevron and where it goes. */
export function BackButton({
	label = "Back",
	bare = false,
	onPress,
	className,
}: {
	/** The page or step it goes back to. */
	label?: string;
	/** The chevron alone, where the screen's own title stands beside it. */
	bare?: boolean;
	onPress: () => void;
	className?: string;
}) {
	return (
		<button
			type="button"
			aria-label={label === "Back" ? "Back" : `Back to ${label}`}
			onClick={onPress}
			className={cn(
				"-ml-1.5 flex h-11 min-w-11 max-w-[45vw] shrink-0 items-center rounded-md pr-2 text-[1.0625rem] text-primary outline-none active:opacity-50 focus-visible:ring-2 focus-visible:ring-ring/60 [&_svg]:size-6 [&_svg]:shrink-0",
				className,
			)}
		>
			<ChevronLeft aria-hidden="true" strokeWidth={2.25} />
			{!bare && <span className="truncate">{label}</span>}
		</button>
	);
}

/** A button of words on a sheet's top line: Cancel at its start, what the sheet does at its end. */
export function BarButton({
	strong = false,
	className,
	...props
}: ComponentProps<"button"> & {
	/** For the one that does it. */
	strong?: boolean;
}) {
	return (
		<button
			type="button"
			{...props}
			className={cn(
				"h-11 shrink-0 rounded-md px-3 text-[1.0625rem] text-primary outline-none active:opacity-50 focus-visible:ring-2 focus-visible:ring-ring/60 disabled:text-muted-foreground",
				strong && "font-semibold",
				className,
			)}
		/>
	);
}

/** A round button with an icon, in a nav bar or on a sheet's top line, easy to hit with a finger. */
export function RoundButton({
	label,
	pressed,
	tour,
	onPress,
	children,
	className,
}: {
	label: string;
	/** For a button that stays on. */
	pressed?: boolean;
	/** The tutorial's name for this button, to light it up. */
	tour?: TourTarget;
	onPress: () => void;
	children: ReactNode;
	className?: string;
}) {
	return (
		<button
			type="button"
			aria-label={label}
			aria-pressed={pressed}
			data-tour={tour}
			onClick={onPress}
			className={cn(
				"press-squash touch-target grid size-9 shrink-0 place-items-center rounded-full bg-foreground/[0.06] text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring/60 aria-pressed:bg-primary/15 aria-pressed:text-primary-ink [&_svg]:size-5",
				className,
			)}
		>
			{children}
		</button>
	);
}
