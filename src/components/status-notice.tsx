import type { ComponentProps, ReactNode } from "react";
import { wordsAndNumber } from "#/lib/notice-words.ts";
import { cn } from "#/lib/utils.ts";

const TONE = {
	warning: "text-warning hover:bg-warning/15",
	primary: "text-primary-ink hover:bg-primary/15",
};

/**
 * A notice in the status bar that opens what it is about: its icon and a few words in its tone,
 * `<StatusNotice icon={<Copy />} onClick={…}>{countOf(5, "duplicate")}</StatusNotice>`. In a bar
 * too narrow for the words (`tightenToFit`) it is its icon and the number in them.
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
	const text = icon ? wordsAndNumber(children) : null;
	return (
		<button
			type="button"
			aria-label={text?.words}
			{...button}
			className={cn(
				"flex shrink-0 items-center gap-1.5 rounded-md px-1.5 py-0.5 [&>svg]:size-3.5",
				TONE[tone],
				className,
			)}
		>
			{icon}
			{text ? (
				<>
					<span className="group-data-tight/notices:hidden">{text.words}</span>
					<span className="hidden group-data-tight/notices:inline">{text.number}</span>
				</>
			) : (
				children
			)}
		</button>
	);
}
