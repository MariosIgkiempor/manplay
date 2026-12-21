import { Link } from "@tanstack/react-router";
import { ChevronRight } from "lucide-react";
import type { ReactNode } from "react";
import { SERVICES } from "#/components/add-place.tsx";
import { BrandIcon } from "#/components/brand-icon.tsx";
import { PageHeader } from "#/components/page-header.tsx";
import { PAGE_ART } from "#/lib/page-layout.ts";
import type { DestinationService } from "#/lib/places.ts";

/**
 * Top of a page that adds a place: where it is added to (`crumb`), and once a service is picked,
 * its mark and the way back to the other services.
 */
export function AddPlaceHeading({
	crumb,
	service,
	title,
}: {
	crumb: ReactNode;
	service?: DestinationService | undefined;
	title: string;
}) {
	return (
		<PageHeader
			art={service && <BrandIcon brand={SERVICES[service].brand} className={PAGE_ART} />}
			kind={
				<>
					{crumb}
					{service && (
						<>
							<ChevronRight className="size-3.5 shrink-0" />
							<Link
								to="."
								search={(prev: object) => ({ ...prev, service: undefined })}
								className="hover:text-foreground hover:underline"
							>
								Other places
							</Link>
						</>
					)}
				</>
			}
			title={title}
		/>
	);
}
