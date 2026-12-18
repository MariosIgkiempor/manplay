import { useNavigate } from "@tanstack/react-router";
import { ChevronRight } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import { AddR2, AddTailscale } from "#/components/add-destination.tsx";
import { type Brand, BrandIcon } from "#/components/brand-icon.tsx";
import { ChooseRole } from "#/components/choose-role.tsx";
import { Framed } from "#/components/frame.tsx";
import { PageHeader } from "#/components/page-header.tsx";
import { PlaceCrumb } from "#/components/place-crumb.tsx";
import { PlaceFrame } from "#/components/place-page.tsx";
import { PullReview } from "#/components/pull-review.tsx";
import { JoinLibraryDialog } from "#/components/shared-library.tsx";
import { type SyncTarget, targetShortName } from "#/lib/api.ts";
import { PAGE_ART, WELL_ROWS } from "#/lib/page-layout.ts";
import type { DestinationService } from "#/lib/places.ts";
import { useSyncTargets } from "#/lib/queries.ts";
import { tourTarget } from "#/lib/tutorial-script.ts";

const SERVICES: { id: DestinationService; brand: Brand; title: string; what: string }[] = [
	{
		id: "tailscale",
		brand: "tailscale",
		title: "Tailscale folder",
		what: "A folder shared from one of your machines",
	},
	{ id: "r2", brand: "cloudflare", title: "Cloudflare R2", what: "A bucket, or a folder in one" },
];

function Heading({
	brand,
	title,
	restore = false,
}: {
	brand?: Brand | undefined;
	title: string;
	/** Going back to the other kinds is still to restore. */
	restore?: boolean;
}) {
	const navigate = useNavigate();
	return (
		<PageHeader
			art={brand ? <BrandIcon brand={brand} className={PAGE_ART} /> : null}
			kind={
				<>
					<PlaceCrumb section="export" current="add" />
					{brand && (
						<>
							<ChevronRight className="size-3.5 shrink-0" />
							<button
								type="button"
								onClick={() =>
									void navigate({ to: "/export/add", search: restore ? { restore } : {} })
								}
								className="hover:text-foreground hover:underline"
							>
								Other kinds
							</button>
						</>
					)}
				</>
			}
			title={title}
		/>
	);
}

/** The kinds of destination a Backup can be on. */
const HOLDS_BACKUPS: ReadonlySet<DestinationService> = new Set(["tailscale", "r2"]);

/** Step one: pick what kind of destination; to restore, where the Backup is. */
function Pick({ restore }: { restore: boolean }) {
	const navigate = useNavigate();
	const services = restore ? SERVICES.filter((s) => HOLDS_BACKUPS.has(s.id)) : SERVICES;
	const added = useSyncTargets().data ?? [];
	return (
		<PlaceFrame header={<Heading title={restore ? "Where is your Backup?" : "Where to?"} />}>
			<Framed>
				<ul className={WELL_ROWS}>
					{restore &&
						added.map((target) => (
							<li key={target.id}>
								<button
									type="button"
									onClick={() =>
										void navigate({
											to: "/export/$targetId",
											params: { targetId: target.id },
										})
									}
									className="flex w-full items-center gap-3 px-4 py-3 text-left outline-none transition-colors hover:bg-muted/40 focus-visible:bg-muted/40"
								>
									<BrandIcon
										brand={target.service.kind === "r2" ? "cloudflare" : "tailscale"}
										className="size-9"
									/>
									<span className="min-w-0 flex-1">
										<span className="block truncate font-medium text-sm">
											{targetShortName(target)}
										</span>
										<span className="block truncate text-muted-foreground text-xs">
											Added already
										</span>
									</span>
									<ChevronRight className="size-4 shrink-0 text-muted-foreground" />
								</button>
							</li>
						))}
					{services.map((s) => (
						<li key={s.id}>
							<button
								type="button"
								onClick={() =>
									void navigate({
										to: "/export/add",
										search: { service: s.id, ...(restore && { restore }) },
									})
								}
								{...(s.id === "tailscale" ? tourTarget("destination-tailscale") : {})}
								className="flex w-full items-center gap-3 px-4 py-3 text-left outline-none transition-colors hover:bg-muted/40 focus-visible:bg-muted/40"
							>
								<BrandIcon brand={s.brand} className="size-9" />
								<span className="min-w-0 flex-1">
									<span className="block font-medium text-sm">{s.title}</span>
									<span className="block truncate text-muted-foreground text-xs">{s.what}</span>
								</span>
								<ChevronRight className="size-4 shrink-0 text-muted-foreground" />
							</button>
						</li>
					))}
				</ul>
			</Framed>
		</PlaceFrame>
	);
}

/**
 * Tailscale or R2: the form, then what the folder is for. A Backup goes to its page; joining a
 * library first offers the songs that are already there.
 */
function SyncTargetStep({ service, restore }: { service: "tailscale" | "r2"; restore: boolean }) {
	const navigate = useNavigate();
	const [added, setAdded] = useState<number | null>(null);
	const [sharing, setSharing] = useState<SyncTarget | null>(null);
	const target = useSyncTargets().data?.find((t) => t.id === added);
	const backupId = target?.role === "backup" ? target.id : null;
	const openTarget = (targetId: number) =>
		void navigate({ to: "/export/$targetId", params: { targetId } });
	useEffect(() => {
		if (backupId !== null) {
			void navigate({ to: "/export/$targetId", params: { targetId: backupId } });
		}
	}, [backupId, navigate]);
	const meta = SERVICES.find((s) => s.id === service);
	// Once added, the form gives way to the next step in the same place.
	let step: ReactNode = null;
	if (target === undefined) {
		step = service === "r2" ? <AddR2 onAdded={setAdded} /> : <AddTailscale onAdded={setAdded} />;
	} else if (target.role === null) {
		step = (
			<ChooseRole
				target={target}
				onShare={() => setSharing(target)}
				startAt={restore ? "restore" : "ask"}
			/>
		);
	} else if (target.role === "remoteLibrary") {
		step = (
			<section aria-label="Pull existing files" className="space-y-3">
				<h2 className="font-medium text-[0.9375rem]">Pull existing files</h2>
				<PullReview targetId={target.id} onDone={() => openTarget(target.id)} />
			</section>
		);
	}
	return (
		<PlaceFrame
			header={<Heading brand={meta?.brand} title={meta?.title ?? ""} restore={restore} />}
		>
			{step}
			{sharing && (
				<JoinLibraryDialog
					place={{ kind: "target", target: sharing }}
					onClose={() => setSharing(null)}
				/>
			)}
		</PlaceFrame>
	);
}

/** Add an export destination: pick the service, then set it up. */
export function AddDestinationPage({
	service,
	restore = false,
}: {
	service?: DestinationService | undefined;
	/** Its Backup is restored once it is added. */
	restore?: boolean;
}) {
	return service === undefined ? (
		<Pick restore={restore} />
	) : (
		<SyncTargetStep service={service} restore={restore} />
	);
}
