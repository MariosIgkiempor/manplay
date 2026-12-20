import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ChevronRight } from "lucide-react";
import type { ReactNode } from "react";
import { AddR2, AddTailscale, usePlaceDrafts } from "#/components/add-destination.tsx";
import { type Brand, BrandIcon } from "#/components/brand-icon.tsx";
import { removeSyncTarget } from "#/lib/api.ts";
import { PAGE_SIDES } from "#/lib/page-layout.ts";
import type { DestinationService } from "#/lib/places.ts";
import { useSyncTargets } from "#/lib/queries.ts";
import { type TourTarget, tourTarget } from "#/lib/tutorial-script.ts";
import { cn } from "#/lib/utils.ts";

/** The services a Remote Library or a Backup can be kept on. */
export const SERVICES: Record<DestinationService, { brand: Brand; title: string; what: string }> = {
	tailscale: {
		brand: "tailscale",
		title: "Tailscale folder",
		what: "A folder shared from one of your machines",
	},
	r2: { brand: "cloudflare", title: "Cloudflare R2", what: "A bucket, or a folder in one" },
};

const SERVICE_TOUR: Partial<Record<DestinationService, TourTarget>> = {
	tailscale: "service-tailscale",
};

/** One place to pick, as a row of its list. */
export function PlaceOptionRow({
	mark,
	title,
	what,
	tour,
	onPick,
}: {
	mark: ReactNode;
	title: string;
	what: string;
	tour?: TourTarget | undefined;
	onPick: () => void;
}) {
	return (
		<li>
			<button
				type="button"
				onClick={onPick}
				{...(tour === undefined ? {} : tourTarget(tour))}
				className={cn(
					PAGE_SIDES,
					"flex w-full items-center gap-3 py-3 text-left outline-none transition-colors hover:bg-muted/50 focus-visible:bg-muted/50",
				)}
			>
				{mark}
				<span className="min-w-0 flex-1">
					<span className="block truncate font-medium text-sm">{title}</span>
					<span className="block truncate text-muted-foreground text-xs">{what}</span>
				</span>
				<ChevronRight className="size-4 shrink-0 text-muted-foreground" />
			</button>
		</li>
	);
}

/** Where to keep it: each service, after places of the caller's own (`children`). */
export function PickService({
	onPick,
	children,
}: {
	onPick: (service: DestinationService) => void;
	children?: ReactNode;
}) {
	return (
		<ul className="divide-y divide-hairline">
			{children}
			{(Object.keys(SERVICES) as DestinationService[]).map((service) => {
				const { brand, title, what } = SERVICES[service];
				return (
					<PlaceOptionRow
						key={service}
						mark={<BrandIcon brand={brand} className="size-9" />}
						title={title}
						what={what}
						tour={SERVICE_TOUR[service]}
						onPick={() => onPick(service)}
					/>
				);
			})}
		</ul>
	);
}

/** A folder or bucket picked in an add form. */
export interface AddedPlace {
	id: number;
	/** Whether this form saved it; false for one that was there before. */
	created: boolean;
}

/** The form that picks the folder or bucket on `service`. */
export function AddPlaceForm({
	service,
	onAdded,
}: {
	service: DestinationService;
	onAdded: (added: AddedPlace) => void;
}) {
	const before = useSyncTargets().data ?? [];
	const added = (id: number) => onAdded({ id, created: !before.some((t) => t.id === id) });
	const drafts = usePlaceDrafts();
	return service === "r2" ? (
		<AddR2 draft={drafts.r2} onAdded={added} />
	) : (
		<AddTailscale draft={drafts.tailscale} onAdded={added} />
	);
}

/**
 * Forgets a place an add form saved and that came to nothing, so none is left without a use.
 * One that was there before stays.
 */
export function useForgetAdded() {
	const queryClient = useQueryClient();
	const forget = useMutation({
		mutationFn: (id: number) => removeSyncTarget(id, undefined),
		onSettled: () => queryClient.invalidateQueries({ queryKey: ["sync-targets"] }),
	});
	return ({ id, created }: AddedPlace) => {
		if (created) {
			forget.mutate(id);
		}
	};
}
