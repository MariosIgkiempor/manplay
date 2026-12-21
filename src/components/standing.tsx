import { CircleCheck, Clock, TriangleAlert } from "lucide-react";
import type { ReactNode } from "react";
import { FieldRow } from "#/components/screen.tsx";
import { StatusIcon } from "#/components/status-icon.tsx";
import { SpinningRecord } from "#/components/vinyl/states.tsx";
import { type TourTarget, tourTarget } from "#/lib/tutorial-script.ts";
import { cn } from "#/lib/utils.ts";

/**
 * How a place stands, as a tone: working, fine, waiting on something, asking for the person, or
 * failed. Not the tone of an operation (`OPS`) or of a fact (`FactTone`).
 */
export type StandingTone = "busy" | "ok" | "waiting" | "warning" | "bad";

/** How a Backup, a restore or the Remote Library stands, in a tone and a few words. */
export interface StandingFacts {
	tone: StandingTone;
	title: string;
	detail?: ReactNode;
}

/** Each tone's icon and colour. */
export const STANDING_ICON: Record<StandingTone, { icon: ReactNode; className: string }> = {
	busy: { icon: <SpinningRecord />, className: "text-muted-foreground" },
	ok: { icon: <CircleCheck />, className: "text-success" },
	waiting: { icon: <Clock />, className: "text-muted-foreground" },
	warning: { icon: <TriangleAlert />, className: "text-warning" },
	bad: { icon: <TriangleAlert />, className: "text-destructive" },
};

/**
 * How a place stands, as a setting's row: its icon and title, the detail under them, and what
 * settles it (`children`) at the end, `<Standing of={backupStanding(status)}><Button /></Standing>`.
 */
export function Standing({
	of,
	tour,
	children,
}: {
	of: StandingFacts;
	tour?: TourTarget | undefined;
	children?: ReactNode;
}) {
	const { icon, className } = STANDING_ICON[of.tone];
	return (
		<FieldRow
			label={
				<span
					aria-live="polite"
					className="flex items-center gap-2 [&_svg]:size-4"
					{...(tour === undefined ? {} : tourTarget(tour))}
				>
					<span className={cn("flex shrink-0", className)}>{icon}</span>
					{of.title}
				</span>
			}
			description={of.detail}
			align="center"
		>
			{children}
		</FieldRow>
	);
}

/** The same as one small icon, the words on hover, e.g. at the end of a sidebar row. */
function Mark({ of, value }: { of: StandingFacts; value?: ReactNode }) {
	const { icon, className } = STANDING_ICON[of.tone];
	return (
		<StatusIcon
			focusable={false}
			icon={icon}
			label={of.title}
			detail={typeof of.detail === "string" ? of.detail : undefined}
			value={value}
			className={cn("[&_svg]:size-3.5", className)}
		/>
	);
}

Standing.Mark = Mark;
