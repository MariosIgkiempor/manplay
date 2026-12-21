import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { AddR2, AddTailscale, usePlaceDrafts } from "#/components/add-destination.tsx";
import { type Brand, BrandIcon } from "#/components/brand-icon.tsx";
import { OptionRow } from "#/components/option-row.tsx";
import { removeSyncTarget } from "#/lib/api.ts";
import type { DestinationService } from "#/lib/places.ts";
import { useSyncTargets } from "#/lib/queries.ts";
import { type TourTarget, tourTarget } from "#/lib/tutorial-script.ts";
import { cn } from "#/lib/utils.ts";

/** The services a Remote Library or a Backup can be kept on. */
export const SERVICES: Record<DestinationService, { brand: Brand; title: string }> = {
	tailscale: { brand: "tailscale", title: "Tailscale folder" },
	r2: { brand: "cloudflare", title: "Cloudflare R2" },
};

const SERVICE_TOUR: Partial<Record<DestinationService, TourTarget>> = {
	tailscale: "service-tailscale",
};

/**
 * Where to keep it: each service, after places of the caller's own (`children`, each an
 * `OptionRow` in an `li`).
 */
export function PickService({
	onPick,
	large = false,
	children,
}: {
	onPick: (service: DestinationService) => void;
	/** Taller rows with bigger names, for the phone's first run. */
	large?: boolean;
	children?: ReactNode;
}) {
	return (
		<ul className="divide-y divide-hairline">
			{children}
			{(Object.keys(SERVICES) as DestinationService[]).map((service) => {
				const { brand, title } = SERVICES[service];
				const tour = SERVICE_TOUR[service];
				return (
					<li key={service}>
						<OptionRow
							className={cn(large && "py-3.5")}
							onClick={() => onPick(service)}
							{...(tour === undefined ? {} : tourTarget(tour))}
						>
							<BrandIcon brand={brand} className="size-9" />
							<OptionRow.Text title={title} className={cn(large && "text-base")} />
							<OptionRow.Chevron />
						</OptionRow>
					</li>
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
