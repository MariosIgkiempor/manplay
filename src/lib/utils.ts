import { type ClassValue, clsx } from "clsx";
import { extendTailwindMerge } from "tailwind-merge";

/** Merges classes knowing the theme's own letter spacings (`styles.css`). */
const twMerge = extendTailwindMerge({ extend: { theme: { tracking: ["caps", "figure"] } } });

export function cn(...inputs: ClassValue[]): string {
	return twMerge(clsx(inputs));
}
