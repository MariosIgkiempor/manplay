import {
	AppWindow,
	ArrowLeft,
	ArrowLeftRight,
	ArrowRight,
	Folder,
	HardDrive,
	Laptop,
	Server,
	Smartphone,
} from "lucide-react";
import { createContext, type ReactNode, useContext } from "react";
import { type DeviceName, timeAgo, timeInDay } from "#/lib/format.ts";
import type { Direction, Place, Route } from "#/lib/moments.ts";
import { usePhoneLayout } from "#/lib/use-phone-layout.ts";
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

const PLACE_ICON = { server: Server, drive: HardDrive, folder: Folder, app: AppWindow } as const;

/** Devices named up to this many; more are counted. */
const DEVICES_NAMED = 2;

function PlaceName({ place }: { place: Place }) {
	const phone = usePhoneLayout();
	const HereIcon = phone ? Smartphone : Laptop;
	if (place.kind === "here") {
		return <PlaceMark icon={<HereIcon />}>this device</PlaceMark>;
	}
	if (place.kind !== "devices") {
		const Icon = PLACE_ICON[place.kind];
		return (
			<PlaceMark icon={<Icon />}>
				<span data-hint={place.full}>{place.name}</span>
			</PlaceMark>
		);
	}
	const { devices } = place;
	const names = devices.map((device) => device.name).join(", ");
	const [first] = devices;
	return (
		<PlaceMark icon={first.here ? <HereIcon /> : <Laptop />}>
			{devices.length === 1 ? (
				<Device {...first} />
			) : (
				<span data-hint={names}>
					{devices.length <= DEVICES_NAMED ? names : `${devices.length} devices`}
				</span>
			)}
		</PlaceMark>
	);
}

function PlaceMark({ icon, children }: { icon: ReactNode; children: ReactNode }) {
	return (
		<span className="inline-flex min-w-0 items-center gap-1.5">
			<span aria-hidden="true" className="shrink-0 text-muted-foreground [&_svg]:size-3.5">
				{icon}
			</span>
			<span className="min-w-0 truncate font-medium">{children}</span>
		</span>
	);
}

const DIRECTION: Record<Direction, { Icon: typeof ArrowRight; label: string }> = {
	out: { Icon: ArrowRight, label: "to" },
	in: { Icon: ArrowLeft, label: "from" },
	both: { Icon: ArrowLeftRight, label: "to and from" },
};

/**
 * Where changes were made, or where they came from and went to. The mark says what kind of place
 * each is; never a colour, which belongs to what was done.
 */
export function RouteName({ route, className }: { route: Route; className?: string }) {
	if (route.kind === "at") {
		return <PlaceName place={route.place} />;
	}
	const { Icon, label } = DIRECTION[route.direction];
	return (
		<span
			className={cn("inline-flex min-w-0 max-w-full flex-wrap items-center gap-x-1.5", className)}
		>
			<PlaceName place={route.from} />
			<Icon aria-label={label} className="size-3.5 shrink-0 text-muted-foreground" />
			<PlaceName place={route.to} />
		</span>
	);
}
