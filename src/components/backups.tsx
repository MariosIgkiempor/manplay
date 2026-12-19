import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { Archive, ArchiveRestore, FolderSync, Plus, Radio, Trash2 } from "lucide-react";
import { BackupMark, BackupNowButton, OneWayFacts } from "#/components/backup-view.tsx";
import { ListPlaceholder, Loaded } from "#/components/loaded.tsx";
import { EmptyState, ErrorLine, Page } from "#/components/page.tsx";
import { PlaceFill, PlaceRow, type PlaceRowProps } from "#/components/place-row.tsx";
import { useRemoveDestination } from "#/components/remove-destination.tsx";
import { Group } from "#/components/screen.tsx";
import { Button } from "#/components/ui/button.tsx";
import { type SyncTarget, tailscaleStatus, targetShortName } from "#/lib/api.ts";
import { backupRecord, backupStanding } from "#/lib/backup-status.ts";
import { LIST_GROUP, useListMotion } from "#/lib/list-motion.ts";
import { PAGE_SIDES } from "#/lib/page-layout.ts";
import { useBackup, useBackups, useDevice, useSyncTargets, useTracks } from "#/lib/queries.ts";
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

/** What every row says: its mark, its name and where it is. */
function useTargetRow({ target, onRemove }: Pick<TargetRowProps, "target" | "onRemove">) {
	const navigate = useNavigate();
	const online = useOnline(target);
	const r2 = target.service.kind === "r2";
	return {
		brand: r2 ? "cloudflare" : "tailscale",
		name: targetShortName(target),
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
		open: () => void navigate({ to: "/backups/$targetId", params: { targetId: target.id } }),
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

/** A folder or bucket whose use was not chosen yet: its page asks. */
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

/** Nothing backed up yet: what a Backup is, and the two ways to begin. */
function NoBackups() {
	const navigate = useNavigate();
	return (
		<EmptyState
			icon={<Archive />}
			title="No Backups yet"
			action={
				<div className="flex flex-wrap justify-center gap-2">
					<Button size="sm" onClick={() => void navigate({ to: "/backups/add", search: {} })}>
						<Plus /> Back up this device
					</Button>
					<Button
						size="sm"
						variant="outline"
						onClick={() => void navigate({ to: "/backups/add", search: { restore: true } })}
					>
						<ArchiveRestore /> Restore from a Backup
					</Button>
				</div>
			}
		>
			A private copy of your songs, playlists and tags, kept up to date on its own. It never changes
			your library.
		</EmptyState>
	);
}

/** Every Backup of this device, and folders added whose use was not chosen yet. */
function BackupList() {
	const targets = useSyncTargets();
	const tracks = useTracks();
	const removal = useRemoveDestination();
	// A Backup removed or added slides the others into their new places.
	const moveRows = useListMotion();
	return (
		<Loaded queries={[targets, tracks]} what="your Backups" placeholder={<ListPlaceholder />}>
			{(all, library) => {
				const list = all.filter((t) => t.role !== "remoteLibrary");
				return (
					<div ref={moveRows}>
						{removal.error && (
							<ErrorLine className={cn(PAGE_SIDES, "py-3")}>{String(removal.error)}</ErrorLine>
						)}
						{list.length === 0 ? (
							<NoBackups />
						) : (
							<Group title="On this device" description={<OneWayFacts />}>
								<div {...LIST_GROUP} className="divide-y divide-hairline">
									{list.map((target) => {
										const Row = target.role === null ? UndecidedRow : BackupRow;
										return (
											<Row
												key={target.id}
												target={target}
												librarySize={library.length}
												onRemove={() => removal.ask(target)}
											/>
										);
									})}
								</div>
							</Group>
						)}
						{removal.dialog}
					</div>
				);
			}}
		</Loaded>
	);
}

export function BackupsPage() {
	const navigate = useNavigate();
	const { songs } = useDevice();
	const targets = useSyncTargets().data;
	const any = targets?.some((t) => t.role !== "remoteLibrary") ?? false;
	const backups = new Set(targets?.filter((t) => t.role === "backup").map((t) => t.id));
	const statuses = (useBackups().data ?? [])
		.filter((view) => backups.has(view.targetId))
		.map((view) => view.status);
	if (songs === "streamed") {
		return (
			<Page title="Backups">
				<EmptyState icon={<Radio />} title="Backups are made on a computer">
					This device streams its songs, so it has no files to copy. Back up the computer that holds
					them.
				</EmptyState>
			</Page>
		);
	}
	return (
		<Page
			title="Backups"
			record={backupRecord(statuses)}
			actions={
				any && (
					<Button
						variant="outline"
						onClick={() => void navigate({ to: "/backups/add", search: {} })}
					>
						<Plus /> New Backup
					</Button>
				)
			}
		>
			<BackupList />
		</Page>
	);
}
