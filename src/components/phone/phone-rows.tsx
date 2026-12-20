import { Link, type LinkProps } from "@tanstack/react-router";
import { ChevronRight } from "lucide-react";
import type { CSSProperties, ReactNode } from "react";
import { cn } from "#/lib/utils.ts";
import { type RecordTone, TONE_COLOR } from "#/lib/vinyl.ts";

interface PhoneRowProps {
	icon: ReactNode;
	label: string;
	trailing?: ReactNode;
	tone?: RecordTone | undefined;
}

const ROW =
	"flex min-h-12 w-full items-center gap-3 px-4 py-2 text-left outline-none active:bg-muted/50 focus-visible:bg-muted/50 [&_svg]:size-4 [&_svg]:shrink-0";

function RowContent({ icon, label, trailing, tone }: PhoneRowProps) {
	return (
		<>
			<span
				className={cn(
					tone === undefined
						? "text-muted-foreground"
						: "grid size-7 shrink-0 place-items-center rounded-[0.4375rem] bg-(--tile) text-white",
				)}
				style={tone === undefined ? undefined : ({ "--tile": TONE_COLOR[tone] } as CSSProperties)}
			>
				{icon}
			</span>
			<span className="min-w-0 flex-1 truncate text-sm">{label}</span>
			{trailing && <span className="text-muted-foreground text-sm tabular-nums">{trailing}</span>}
			<ChevronRight className="text-muted-foreground/60" />
		</>
	);
}

/**
 * A row that opens a page, as tall as a finger needs, ending in a chevron. With `tone` its icon
 * sits on a small tile in that colour, as in an iPhone's settings.
 */
export function PhoneLink({
	icon,
	label,
	trailing,
	tone,
	...link
}: PhoneRowProps & Pick<LinkProps, "to" | "search">) {
	return (
		<Link {...link} className={ROW}>
			<RowContent icon={icon} label={label} trailing={trailing} tone={tone} />
		</Link>
	);
}

/** The same row where what it opens is no page of its own: details, a picker. */
export function PhoneButton({ onClick, ...row }: PhoneRowProps & { onClick: () => void }) {
	return (
		<button type="button" onClick={onClick} className={ROW}>
			<RowContent {...row} />
		</button>
	);
}
