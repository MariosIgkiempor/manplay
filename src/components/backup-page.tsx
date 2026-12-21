import { Navigate, useNavigate } from "@tanstack/react-router";
import { Archive, ArchiveRestore, FolderOpen, FolderX, Trash2 } from "lucide-react";
import { useState } from "react";
import { BackupPanel } from "#/components/backup-view.tsx";
import { ChooseRole } from "#/components/choose-role.tsx";
import { HeaderMenu } from "#/components/header-menu.tsx";
import { HistoryList } from "#/components/history-list.tsx";
import { JellyfinSection } from "#/components/jellyfin-section.tsx";
import { JoinLibraryDialog } from "#/components/join-library.tsx";
import { Loaded } from "#/components/loaded.tsx";
import { PageErrors } from "#/components/mutation-errors.tsx";
import { PlaceGone, PlacePage } from "#/components/place-page.tsx";
import { FolderSettings, RemoveRow, SyncedFigure } from "#/components/place-settings.tsx";
import { useRemoveDestination } from "#/components/remove-destination.tsx";
import { RestoreFromBackup } from "#/components/restore.tsx";
import { Group } from "#/components/screen.tsx";
import { type SyncTarget, targetShortName } from "#/lib/api.ts";
import { backupRecord } from "#/lib/backup-status.ts";
import { syncEntries } from "#/lib/history.ts";
import { useBackup, useRestore, useSyncHistory, useSyncTargets, useTracks } from "#/lib/queries.ts";
import { usePlaceTab } from "#/lib/use-place-tab.ts";

/** The runs that went to one Backup, under how it stands. */
function RunHistory({ target }: { target: SyncTarget }) {
	const history = useSyncHistory();
	return (
		<Group title="Runs" titleHidden>
			<Loaded queries={[history]} what="this Backup's runs">
				{(runs) => (
					<HistoryList
						entries={syncEntries(runs.filter((r) => r.targetId === target.id))}
						empty="Nothing backed up yet"
					>
						<HistoryList.Figures />
					</HistoryList>
				)}
			</Loaded>
		</Group>
	);
}

/** A folder or bucket that was added and whose use nobody has chosen yet: the page asks. */
function Undecided({ target, onShare }: { target: SyncTarget; onShare: () => void }) {
	const rejoin = useRestore().data?.rejoin ?? null;
	// Its key is not in a Backup, so a restored R2 bucket asks for it here.
	const needsKey = rejoin?.targetId === target.id && target.service.kind === "r2";
	return (
		<>
			<ChooseRole target={target} onShare={onShare} />
			{needsKey && <FolderSettings target={target} />}
		</>
	);
}

/** How much of the library the Backup holds, by its own count. */
function HeldFigure({ target }: { target: SyncTarget }) {
	const librarySize = useTracks().data?.length;
	const held = useBackup(target.id).data?.songsHeld ?? target.syncedTracks;
	return librarySize !== undefined && <SyncedFigure synced={held} total={librarySize} />;
}

/** Its menu: the files there, and removing it from dubpl8. */
function BackupMenu({
	target,
	removal,
}: {
	target: SyncTarget;
	removal: ReturnType<typeof useRemoveDestination>;
}) {
	const navigate = useNavigate();
	return (
		<HeaderMenu
			size="sm"
			entries={[
				{
					label: "Browse files",
					icon: <FolderOpen />,
					onSelect: () => void navigate({ to: "/files", search: { target: target.id } }),
				},
				"separator",
				{
					label: target.role === "backup" ? "Remove Backup…" : "Remove…",
					icon: <Trash2 />,
					destructive: true,
					disabled: removal.busy,
					onSelect: () => removal.ask(target),
				},
			]}
		/>
	);
}

/**
 * One Backup: how it stands and its runs, the two ways back from it, and where it is kept. One
 * without a role yet asks what it is for.
 */
export function BackupPage({ id, onRemoved }: { id: number; onRemoved: () => void }) {
	const targets = useSyncTargets();
	const [tab, setTab] = usePlaceTab(["backup", "restore", "settings"]);
	const [sharing, setSharing] = useState<SyncTarget | null>(null);
	const removal = useRemoveDestination(onRemoved);
	const target = targets.data?.find((t) => t.id === id);
	const status = useBackup(id).data?.status;
	if (!target) {
		return (
			<PlaceGone
				section="backups"
				what="Backups"
				read={targets}
				icon={<FolderX />}
				title="Backup removed"
			/>
		);
	}
	// The dialog stays until it is closed: it may still say how the first sync went.
	if (target.role === "remoteLibrary" && sharing === null) {
		return <Navigate to="/remote" replace />;
	}
	const isBackup = target.role === "backup";
	return (
		<PlacePage label="Backup view" tab={tab} onTab={setTab}>
			<PlacePage.Header
				place={{
					section: "backups",
					key: `target:${target.id}`,
					brand: target.service.kind === "r2" ? "cloudflare" : "tailscale",
				}}
				record={isBackup && status ? backupRecord([status]) : "cut"}
				title={targetShortName(target)}
				titleHint={`${target.machine}: ${target.path.join(" / ") || "Bucket root"}`}
				actions={<BackupMenu target={target} removal={removal} />}
				meta={isBackup && <HeldFigure target={target} />}
			/>
			{/* A failed action is said at the top of the page, above what it was done to. */}
			<PageErrors of={[removal.error]} />
			{isBackup ? (
				<>
					<PlacePage.Tab name="backup" label="Backup" icon={<Archive />}>
						<BackupPanel target={target} onSettings={() => setTab("settings")}>
							<RunHistory target={target} />
						</BackupPanel>
					</PlacePage.Tab>
					<PlacePage.Tab name="restore" label="Restore" icon={<ArchiveRestore />}>
						<RestoreFromBackup target={target} />
					</PlacePage.Tab>
					<PlacePage.Settings>
						<FolderSettings target={target}>
							<RemoveRow
								target={target}
								onRemove={() => removal.remove(target)}
								busy={removal.busy || removal.removing}
							/>
						</FolderSettings>
						<JellyfinSection targetId={target.id} />
					</PlacePage.Settings>
				</>
			) : (
				<Undecided target={target} onShare={() => setSharing(target)} />
			)}
			{sharing && (
				<JoinLibraryDialog
					place={{ kind: "target", target: sharing }}
					onClose={() => setSharing(null)}
				/>
			)}
			{removal.dialog}
		</PlacePage>
	);
}
