import type { ReactNode } from "react";
import { Hint } from "#/components/ui/hint.tsx";
import { cn } from "#/lib/utils.ts";

const TONES = {
	muted: "text-muted-foreground/70",
	primary: "text-primary",
	warning: "text-warning",
	success: "text-success",
} as const;

/**
 * A state shown as a small icon beside a name, e.g. "Shared library" or "Off", optionally with a
 * short figure after it ("37"): hovering or focusing it shows what it is and what it means.
 */
export function StatusIcon({
	icon,
	label,
	detail,
	value,
	tone = "muted",
	focusable = true,
	className,
}: {
	icon: ReactNode;
	label: string;
	/** One line on what it means. */
	detail?: string | undefined;
	/** A short figure after the icon, said in full by `label`. */
	value?: ReactNode;
	tone?: "muted" | "primary" | "warning" | "success";
	/** Takes keyboard focus for its hint; off inside something already focusable. */
	focusable?: boolean;
	className?: string | undefined;
}) {
	return (
		<Hint label={label} detail={detail}>
			<span
				role="img"
				aria-label={label}
				tabIndex={focusable ? 0 : undefined}
				className={cn(
					"shrink-0 rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring/60 [&_svg]:size-3.5",
					value === undefined
						? "inline-grid size-4 place-items-center"
						: "inline-flex items-center gap-1 text-xs tabular-nums",
					TONES[tone],
					className,
				)}
			>
				{icon}
				{value}
			</span>
		</Hint>
	);
}
