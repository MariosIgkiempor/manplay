import { useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { ChevronRight } from "lucide-react";
import { type ReactNode, useState } from "react";
import {
	type AddedPlace,
	AddPlaceForm,
	PickService,
	PlaceOptionRow,
	SERVICES,
	useForgetAdded,
} from "#/components/add-place.tsx";
import { NOT_ENCRYPTED } from "#/components/backup-view.tsx";
import { BrandIcon } from "#/components/brand-icon.tsx";
import { ErrorLine } from "#/components/page.tsx";
import { PageHeader } from "#/components/page-header.tsx";
import { PlaceCrumb } from "#/components/place-crumb.tsx";
import { RestoreLibrary } from "#/components/restore.tsx";
import { Group, Screen } from "#/components/screen.tsx";
import { listSyncTargets, targetShortName } from "#/lib/api.ts";
import { PAGE_ART, PAGE_SIDES } from "#/lib/page-layout.ts";
import type { DestinationService } from "#/lib/places.ts";
import { useChooseBackup, useSyncTargets } from "#/lib/queries.ts";
import { cn } from "#/lib/utils.ts";

function Heading({
	service,
	restore,
}: {
	service?: DestinationService | undefined;
	restore: boolean;
}) {
	return (
		<PageHeader
			art={service && <BrandIcon brand={SERVICES[service].brand} className={PAGE_ART} />}
			kind={
				<>
					<PlaceCrumb section="backups" current="add" />
					{service && (
						<>
							<ChevronRight className="size-3.5 shrink-0" />
							<Link
								to="/backups/add"
								search={restore ? { restore } : {}}
								className="hover:text-foreground hover:underline"
							>
								Other places
							</Link>
						</>
					)}
				</>
			}
			title={restore ? "Restore from a Backup" : "Back up this device"}
		/>
	);
}

/** To restore: the places added already come first, as one of them may hold the Backup. */
function KnownPlaces() {
	const navigate = useNavigate();
	const known = useSyncTargets().data?.filter((t) => t.role !== "remoteLibrary") ?? [];
	return known.map((target) => (
		<PlaceOptionRow
			key={target.id}
			mark={
				<BrandIcon
					brand={target.service.kind === "r2" ? "cloudflare" : "tailscale"}
					className="size-9"
				/>
			}
			title={targetShortName(target)}
			what="Added already"
			onPick={() => void navigate({ to: "/backups/$targetId", params: { targetId: target.id } })}
		/>
	));
}

function Pick({ restore }: { restore: boolean }) {
	const navigate = useNavigate();
	return (
		<Screen header={<Heading restore={restore} />}>
			<Group
				title={restore ? "Where is your Backup?" : "Where should the copy go?"}
				titleHidden
				description={!restore && NOT_ENCRYPTED}
			>
				<PickService
					onPick={(service) =>
						void navigate({
							to: "/backups/add",
							search: { service, ...(restore && { restore }) },
						})
					}
				>
					{restore && <KnownPlaces />}
				</PickService>
			</Group>
		</Screen>
	);
}

/**
 * The folder or bucket, then straight on: it becomes a Backup as it is added, and its page shows
 * the first run. To restore, what it holds is shown instead, and it is forgotten again when
 * nothing is restored from it.
 */
function Place({ service, restore }: { service: DestinationService; restore: boolean }) {
	const navigate = useNavigate();
	const queryClient = useQueryClient();
	const choose = useChooseBackup();
	const forget = useForgetAdded();
	const targets = useSyncTargets().data ?? [];
	const [restoringFrom, setRestoringFrom] = useState<AddedPlace | null>(null);
	const [problem, setProblem] = useState<string | null>(null);
	const source = targets.find((t) => t.id === restoringFrom?.id);

	const onAdded = async (added: AddedPlace) => {
		setProblem(null);
		// Read again: what a place that was there before is for decides what comes next.
		const now = await queryClient.fetchQuery({
			queryKey: ["sync-targets"],
			queryFn: listSyncTargets,
		});
		const role = now.find((t) => t.id === added.id)?.role;
		if (restore && role !== "remoteLibrary") {
			setRestoringFrom(added);
			return;
		}
		if (role === "remoteLibrary") {
			setProblem("Your Remote Library is kept there. Pick another folder.");
			return;
		}
		if (role !== "backup") {
			try {
				await choose.mutateAsync(added.id);
			} catch (error) {
				forget(added);
				setProblem(String(error));
				return;
			}
		}
		void navigate({ to: "/backups/$targetId", params: { targetId: added.id } });
	};

	let step: ReactNode = <AddPlaceForm service={service} onAdded={(added) => void onAdded(added)} />;
	if (restoringFrom !== null && source) {
		step = (
			<RestoreLibrary
				target={source}
				onCancel={() => {
					forget(restoringFrom);
					setRestoringFrom(null);
				}}
			/>
		);
	}
	return (
		<Screen header={<Heading service={service} restore={restore} />}>
			{problem !== null && <ErrorLine className={cn(PAGE_SIDES, "py-3")}>{problem}</ErrorLine>}
			{step}
		</Screen>
	);
}

/** Back up this device, or restore one: where the copy is kept, then the folder there. */
export function AddBackupPage({
	service,
	restore = false,
}: {
	service?: DestinationService | undefined;
	restore?: boolean | undefined;
}) {
	return service === undefined ? (
		<Pick restore={restore} />
	) : (
		<Place service={service} restore={restore} />
	);
}
