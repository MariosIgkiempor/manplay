import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { FolderOpen, FolderSync, Plus, Trash2, Upload } from "lucide-react";
import type { ReactNode } from "react";
import { BackupMark, BackupNowButton } from "#/components/backup-view.tsx";
import { FrameSection } from "#/components/frame.tsx";
import { ListPlaceholder, Loaded } from "#/components/loaded.tsx";
import { EmptyState, ErrorLine } from "#/components/page.tsx";
import { PlaceFill, PlaceRow, type PlaceRowProps } from "#/components/place-row.tsx";
import { RekordboxExportButton } from "#/components/rekordbox-view.tsx";
import { useRemoveDestination } from "#/components/remove-destination.tsx";
import { LibraryBadge } from "#/components/shared-library.tsx";
import { SyncButton } from "#/components/sync-flow.tsx";
import { Button } from "#/components/ui/button.tsx";
import { useSyncProgress } from "#/context/sync-progress-context.ts";
import { type SyncTarget, tailscaleStatus, targetShortName, type UsbDrive } from "#/lib/api.ts";
import { backupStanding } from "#/lib/backup-status.ts";
import { formatBytes, timeAgo } from "#/lib/format.ts";
import { baseName } from "#/lib/fs-path.ts";
import { LIST_GROUP, useListMotion } from "#/lib/list-motion.ts";
import { useBackup, useSyncHistory, useSyncTargets, useTracks } from "#/lib/queries.ts";
import { useRekordbox } from "#/lib/use-rekordbox.ts";
import { useUsbDrives } from "#/lib/use-usb.ts";
import { cn } from "#/lib/utils.ts";

const plural = (n: number, one: string, many: string) =>
	`${n.toLocaleString()} ${n === 1 ? one : many}`;

function useOnline(target: SyncTarget): boolean | undefined {
	const machines = useQuery({
		queryKey: ["ts-status"],
		queryFn: tailscaleStatus,
		enabled: target.service.kind === "tailscale",
	});
	return machines.data?.machines.find((m) => m.name === target.machine)?.online;
}

interface TargetRowProps {
	target: SyncTarget;
	librarySize: number;
	onRemove: () => void;
}

/** What every destination's row says whatever it is for: its mark, its name and where it is. */
function useTargetRow({ target, onRemove }: Pick<TargetRowProps, "target" | "onRemove">) {
	const navigate = useNavigate();
	const online = useOnline(target);
	const r2 = target.service.kind === "r2";
	return {
		brand: r2 ? "cloudflare" : "tailscale",
		name: targetShortName(target),
		badge: <LibraryBadge target={target} />,
		whereTitle: `${target.machine}: ${target.path.join(" / ") || "bucket root"}`,
		where: (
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
		),
		open: () => void navigate({ to: "/export/$targetId", params: { targetId: target.id } }),
		menu: [{ label: "Remove…", icon: <Trash2 />, destructive: true, onSelect: onRemove }],
	} satisfies Partial<PlaceRowProps>;
}

/** A Backup: how it stands, and a run on demand. */
function BackupRow({ target, librarySize, onRemove }: TargetRowProps) {
	const row = useTargetRow({ target, onRemove });
	const view = useBackup(target.id).data;
	const held = view?.songsHeld ?? target.syncedTracks;
	return (
		<PlaceRow
			{...row}
			fill={
				<PlaceFill
					value={held}
					total={librarySize}
					label={`${held.toLocaleString()} of ${plural(librarySize, "song", "songs")}`}
				/>
			}
			status={
				view && (
					<span className="flex items-center gap-1.5">
						<BackupMark status={view.status} />
						<span className="truncate">{backupStanding(view.status).title}</span>
					</span>
				)
			}
			action={<BackupNowButton targetId={target.id} status={view?.status} />}
		/>
	);
}

/** A destination whose use was not chosen yet: its page asks. */
function UndecidedRow({ target, onRemove }: TargetRowProps) {
	const row = useTargetRow({ target, onRemove });
	return (
		<PlaceRow
			{...row}
			fill={<span />}
			status="Nothing is copied yet"
			action={
				<Button size="sm" variant="outline" onClick={row.open}>
					<FolderSync /> Set up
				</Button>
			}
		/>
	);
}

function TargetRow(props: TargetRowProps) {
	switch (props.target.role) {
		case "remoteLibrary":
			return <RemoteLibraryRow {...props} />;
		case "backup":
			return <BackupRow {...props} />;
		case null:
			return <UndecidedRow {...props} />;
	}
}

function RemoteLibraryRow({ target, librarySize, onRemove }: TargetRowProps) {
	const row = useTargetRow({ target, onRemove });
	const progress = useSyncProgress();
	const history = useSyncHistory();
	const live = [...progress.values()].find((p) => p.targetId === target.id);
	const last = history.data?.find((r) => r.targetId === target.id);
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
			{...row}
			fill={fill}
			status={status}
			action={
				<SyncButton size="sm" variant="outline" ids={[target.id]} disabled={progress.size > 0} />
			}
		/>
	);
}

function RekordboxRow() {
	const navigate = useNavigate();
	const { status, choose, stop } = useRekordbox();
	const s = status.data;
	if (!s?.path) {
		return null;
	}
	let line: ReactNode =
		s.exportedAt === null ? "Not exported yet" : `Exported ${timeAgo(s.exportedAt)}`;
	if (s.error) {
		line = <ErrorLine compact>{s.error}</ErrorLine>;
	}
	return (
		<PlaceRow
			brand="rekordbox"
			name="rekordbox XML"
			where={baseName(s.path)}
			whereTitle={s.path}
			fill={
				<div className="text-muted-foreground text-xs tabular-nums">
					{plural(s.playlists, "playlist", "playlists")}, {plural(s.tracks, "song", "songs")}
				</div>
			}
			status={line}
			action={<RekordboxExportButton size="sm" variant="outline" />}
			open={() => void navigate({ to: "/export/rekordbox" })}
			menu={[
				{ label: "Change location…", icon: <FolderOpen />, onSelect: () => choose.mutate() },
				{
					label: "Remove",
					icon: <Trash2 />,
					destructive: true,
					onSelect: () => stop.mutate(),
				},
			]}
		/>
	);
}

function UsbRow({ drive }: { drive: UsbDrive }) {
	const navigate = useNavigate();
	const open = () => void navigate({ to: "/export/usb", search: { mount: drive.mount } });
	const used = drive.totalBytes - drive.freeBytes;
	return (
		<PlaceRow
			brand="usb"
			name={drive.name}
			where={[
				"CDJ USB",
				drive.filesystem.toUpperCase(),
				drive.hasLibrary ? "" : "no rekordbox library yet",
				drive.writable ? "" : "read-only",
			]
				.filter(Boolean)
				.join(", ")}
			fill={
				<PlaceFill
					value={used}
					total={drive.totalBytes}
					label={`${formatBytes(drive.freeBytes)} free`}
				/>
			}
			status="Plugged in"
			action={
				<Button size="sm" variant="outline" onClick={open}>
					Browse
				</Button>
			}
			open={open}
			menu={[]}
		/>
	);
}

/** Every export destination in one list: sync folders, the rekordbox file, plugged-in drives. */
export function Destinations() {
	const navigate = useNavigate();
	const targets = useSyncTargets();
	const tracks = useTracks();
	const drives = useUsbDrives();
	const rekordbox = useRekordbox().status;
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
			queries={[targets, drives, rekordbox, tracks]}
			what="destinations"
			placeholder={
				<FrameSection title="Destinations" action={addButton}>
					<ListPlaceholder />
				</FrameSection>
			}
		>
			{(list, plugged, status, library) => {
				const count = list.length + plugged.length + (status.path ? 1 : 0);
				// Nothing to list: the page's empty state stands alone, as on every other page.
				if (count === 0) {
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
								A Tailscale folder, an R2 bucket, a rekordbox file or a USB drive.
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
								<RekordboxRow />
								{plugged.map((d) => (
									<UsbRow key={d.mount} drive={d} />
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
