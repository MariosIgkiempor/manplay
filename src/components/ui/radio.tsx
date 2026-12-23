import type { ComponentProps } from "react";
import { cn } from "#/lib/utils.ts";

/** One choice of a group, by the app's own mark: a ring that fills round a dot once chosen. */
export function RadioChoice({
	className,
	children,
	...input
}: Omit<ComponentProps<"input">, "type">) {
	return (
		<label
			className={cn(
				"flex items-start gap-2 pointer-coarse:py-1 text-foreground text-sm",
				className,
			)}
		>
			<input
				type="radio"
				className="mt-0.5 size-4 shrink-0 appearance-none rounded-full border border-muted-foreground/70 bg-background outline-none checked:border-[5px] checked:border-primary focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50"
				{...input}
			/>
			<span className="min-w-0">{children}</span>
		</label>
	);
}
