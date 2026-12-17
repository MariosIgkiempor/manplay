import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { Plus, Trash2, Upload } from "lucide-react";
import type { ReactNode } from "react";
import { FrameSection } from "#/components/frame.tsx";
import { ListPlaceholder, Loaded } from "#/components/loaded.tsx";
import { EmptyState, ErrorLine } from "#/components/page.tsx";
import { PlaceFill, PlaceRow } from "#/components/place-row.tsx";
import { useRemoveDestination } from "#/components/remove-destination.tsx";
import { LibraryBadge } from "#/components/shared-library.tsx";
import { SyncButton } from "#/components/sync-flow.tsx";
import { Button } from "#/components/ui/button.tsx";
import { useSyncProgress } from "#/context/sync-progress-context.ts";
import { isR2, type SyncTarget, tailscaleStatus, targetShortName } from "#/lib/api.ts";
import { timeAgo } from "#/lib/format.ts";
import { baseName } from "#/lib/fs-path.ts";
import { LIST_GROUP, useListMotion } from "#/lib/list-motion.ts";
import { useSyncHistory, useSyncTargets, useTracks } from "#/lib/queries.ts";
import { cn } from "#/lib/utils.ts";

const plural = (n: number, one: string, many: string) =>
	`${n.toLocaleString()} ${n === 1 ? one : many}`;

function useOnline(target: SyncTarget): boolean | undefined {
	const machines = useQuery({
		queryKey: ["ts-status"],
		queryFn: tailscaleStatus,
		enabled: !isR2(target),
	});
	return machines.data?.machines.find((m) => m.name === target.machine)?.online;
}

function TargetRow({
	target,
	librarySize,
	onRemove,
}: {
	target: SyncTarget;
	librarySize: number;
	onRemove: () => void;
}) {
	const navigate = useNavigate();
	const progress = useSyncProgress();
	const history = useSyncHistory();
	const online = useOnline(target);
	const live = [...progress.values()].find((p) => p.targetId === target.id);
	const last = history.data?.find((r) => r.targetId === target.id);
	const r2 = isR2(target);
	let status: ReactNode = last ? `Synced ${timeAgo(last.finishedAt)}` : "Never synced";
	// While it syncs, the bar is the run's and the status names the file it is on.
	let fill = (
		<PlaceFill
			value={target.syncedTracks}
			total={librarySize}
			label={`${target.syncedTracks.toLocaleString()} of ${plural(librarySize, "song", "songs")}`}
		/>
	);
	if (live) {
		status = <span className="block truncate">{baseName(live.current) || "Starting…"}</span>;
		fill = (
			<PlaceFill
				value={live.done}
				total={live.total}
				label={
					<span className="text-foreground">
						Syncing {live.done.toLocaleString()} of {live.total.toLocaleString()}
						{live.failed > 0 && <span className="text-warning"> · {live.failed} failed</span>}
					</span>
				}
			/>
		);
	}
	return (
		<PlaceRow
			brand={r2 ? "cloudflare" : "tailscale"}
			name={targetShortName(target)}
			badge={<LibraryBadge target={target} />}
			whereTitle={`${target.machine}: ${target.path.join(" / ") || "bucket root"}`}
			where={
				<span className="inline-flex items-center gap-1.5">
					{!r2 && (
						<span
							role="img"
							aria-label={online ? "Online" : "Offline"}
							data-hint={online ? "Online" : "Offline"}
							className={cn(
								"size-1.5 shrink-0 rounded-full",
								online ? "bg-success" : "bg-muted-foreground/60",
							)}
						/>
					)}
					{r2 ? target.path.join(" / ") || "Bucket root" : target.machine}
				</span>
			}
			fill={fill}
			status={status}
			action={
				<SyncButton size="sm" variant="outline" ids={[target.id]} disabled={progress.size > 0} />
			}
			open={() => void navigate({ to: "/export/$targetId", params: { targetId: target.id } })}
			menu={[{ label: "Remove…", icon: <Trash2 />, destructive: true, onSelect: onRemove }]}
		/>
	);
}

/** Every export destination in one list: Tailscale folders and R2 buckets. */
export function Destinations() {
	const navigate = useNavigate();
	const targets = useSyncTargets();
	const tracks = useTracks();
	const removal = useRemoveDestination();
	const add = () => void navigate({ to: "/export/add", search: {} });
	// A destination removed or added slides the others into their new places.
	const moveRows = useListMotion();
	const addButton = (
		<Button size="sm" variant="outline" onClick={add}>
			<Plus /> Add destination
		</Button>
	);

	return (
		<Loaded
			queries={[targets, tracks]}
			what="destinations"
			placeholder={
				<FrameSection title="Destinations" action={addButton}>
					<ListPlaceholder />
				</FrameSection>
			}
		>
			{(list, library) => {
				// Nothing to list: the page's empty state stands alone, as on every other page.
				if (list.length === 0) {
					return (
						<>
							{removal.error && <ErrorLine>{String(removal.error)}</ErrorLine>}
							<EmptyState
								icon={<Upload />}
								title="No destinations yet"
								action={
									<Button size="sm" onClick={add}>
										<Plus /> Add destination
									</Button>
								}
							>
								A Tailscale folder or an R2 bucket.
							</EmptyState>
							{removal.dialog}
						</>
					);
				}
				return (
					<div ref={moveRows}>
						<FrameSection title="Destinations" action={addButton}>
							{removal.error && (
								<div className="px-4 py-3">
									<ErrorLine>{String(removal.error)}</ErrorLine>
								</div>
							)}
							<div {...LIST_GROUP} className="divide-y divide-hairline">
								{list.map((t) => (
									<TargetRow
										key={t.id}
										target={t}
										librarySize={library.length}
										onRemove={() => removal.ask(t)}
									/>
								))}
							</div>
							{removal.dialog}
						</FrameSection>
					</div>
				);
			}}
		</Loaded>
	);
}
