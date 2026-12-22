import { Link, type LinkProps } from "@tanstack/react-router";
import type { CSSProperties, ReactNode } from "react";
import { OptionRow } from "#/components/option-row.tsx";
import type { TourTarget } from "#/lib/tutorial-script.ts";
import { type RecordTone, TONE_COLOR } from "#/lib/vinyl.ts";

interface PhoneRowProps {
	icon: ReactNode;
	label: string;
	trailing?: ReactNode;
	tone?: RecordTone | undefined;
}

/** A settings row's line of an `OptionRow`, its icon on a small tile in `tone` as in an iPhone's. */
function RowContent({ icon, label, trailing, tone }: PhoneRowProps) {
	return (
		<>
			{tone === undefined ? (
				<span className="shrink-0 text-muted-foreground [&_svg]:size-4">{icon}</span>
			) : (
				<OptionRow.Mark
					className="size-7 rounded-[0.4375rem] bg-(--tile) text-white"
					style={{ "--tile": TONE_COLOR[tone] } as CSSProperties}
				>
					{icon}
				</OptionRow.Mark>
			)}
			<OptionRow.Text title={label} className="font-normal" />
			{trailing && <span className="text-muted-foreground text-sm tabular-nums">{trailing}</span>}
			<OptionRow.Chevron className="text-muted-foreground/60" />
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
	tour,
	...link
}: PhoneRowProps &
	Pick<LinkProps, "to" | "search"> & {
		/** The tutorial's name for this row, to light it up. */
		tour?: TourTarget;
	}) {
	return (
		<OptionRow render={<Link {...link} />} data-tour={tour} className="py-2">
			<RowContent icon={icon} label={label} trailing={trailing} tone={tone} />
		</OptionRow>
	);
}

/** The same row where what it opens is no page of its own: details, a picker. */
export function PhoneButton({ onClick, ...row }: PhoneRowProps & { onClick: () => void }) {
	return (
		<OptionRow onClick={onClick} className="py-2">
			<RowContent {...row} />
		</OptionRow>
	);
}
