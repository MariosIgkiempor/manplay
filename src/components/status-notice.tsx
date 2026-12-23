import type { ComponentProps, ReactNode } from "react";
import { cn } from "#/lib/utils.ts";

const TONE = {
	warning: "text-warning hover:bg-warning/15",
	primary: "text-primary-ink hover:bg-primary/15",
};

/**
 * A notice in the status bar that opens what it is about: its icon and a few words in its tone,
 * `<StatusNotice icon={<Copy />} onClick={…}>{countOf(5, "duplicate")}</StatusNotice>`.
 */
export function StatusNotice({
	tone = "warning",
	icon,
	className,
	children,
	...button
}: ComponentProps<"button"> & {
	tone?: keyof typeof TONE;
	/** Before the words; left out where the words draw their own, as a job's pill does. */
	icon?: ReactNode;
}) {
	return (
		<button
			type="button"
			{...button}
			className={cn(
				"flex items-center gap-1.5 rounded-md px-1.5 py-0.5 [&>svg]:size-3.5",
				TONE[tone],
				className,
			)}
		>
			{icon}
			{children}
		</button>
	);
}
