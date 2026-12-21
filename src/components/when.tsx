import { createContext, type ReactNode, useContext } from "react";
import { type DeviceName, timeAgo, timeInDay } from "#/lib/format.ts";
import { cn } from "#/lib/utils.ts";

/** A device's name, and a quiet "(this device)" after it when it is this one. */
export function Device({ name, here, className }: DeviceName & { className?: string }) {
	return (
		<span className={cn("min-w-0", className)}>
			<span className="font-medium">{name}</span>
			{here && <span className="text-muted-foreground text-xs"> (this device)</span>}
		</span>
	);
}

/** Set inside a day's group, where a time says the time of day for any day but today. */
const InDay = createContext(false);

function WhenInDay({ children }: { children: ReactNode }) {
	return <InDay.Provider value>{children}</InDay.Provider>;
}

/**
 * When something happened: how long ago, or under a day's heading (`When.InDay`) the time of day
 * for days before today. The date and time in full on hover, then `more`, such as how long it took.
 */
export function When({
	at,
	more,
	className,
}: {
	at: number;
	more?: string | undefined;
	className?: string;
}) {
	const inDay = useContext(InDay);
	const date = new Date(at * 1000).toLocaleString();
	return (
		<span
			className={cn("text-muted-foreground text-xs tabular-nums", className)}
			data-hint={more ? `${date} · ${more}` : date}
		>
			{inDay ? timeInDay(at) : timeAgo(at)}
		</span>
	);
}

When.InDay = WhenInDay;
