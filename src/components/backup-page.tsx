import { Navigate, useNavigate } from "@tanstack/react-router";
import { Archive, ArchiveRestore, FolderOpen, FolderX, Settings2, Trash2 } from "lucide-react";
import { type ReactNode, useState } from "react";
import { BackupPanel } from "#/components/backup-view.tsx";
import { ChooseRole } from "#/components/choose-role.tsx";
import { DestinationHeader } from "#/components/destination-header.tsx";
import { HeaderMenu } from "#/components/header-menu.tsx";
import { HistoryList } from "#/components/history-list.tsx";
import { JellyfinSection } from "#/components/jellyfin-section.tsx";
import { JoinLibraryDialog } from "#/components/join-library.tsx";
import { Loaded } from "#/components/loaded.tsx";
import { ErrorLine } from "#/components/page.tsx";
import { PlaceGone } from "#/components/place-page.tsx";
import { FolderSettings, RemoveRow, SyncedFigure } from "#/components/place-settings.tsx";
import { useRemoveDestination } from "#/components/remove-destination.tsx";
import { RestoreFromBackup } from "#/components/restore.tsx";
import { Group, Screen } from "#/components/screen.tsx";
import { Segmented } from "#/components/view-toggle.tsx";
import { type SyncTarget, targetShortName } from "#/lib/api.ts";
import { backupRecord } from "#/lib/backup-status.ts";
import { syncEntries } from "#/lib/history.ts";
import { PAGE_SIDES } from "#/lib/page-layout.ts";
import { useBackup, useRestore, useSyncHistory, useSyncTargets, useTracks } from "#/lib/queries.ts";
import { cn } from "#/lib/utils.ts";

type Tab = "backup" | "restore" | "settings";

/** The runs that went to one Backup, under how it stands. */
function RunHistory({ target }: { target: SyncTarget }) {
	const history = useSyncHistory();
	return (
		<Group title="Runs">
			<Loaded queries={[history]} what="this Backup's runs">
				{(runs) => (
					<HistoryList
						entries={syncEntries(runs.filter((r) => r.targetId === target.id))}
						empty="Nothing backed up yet"
						titled={false}
					/>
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

const TABS = [
	{ value: "backup", label: "Backup", icon: <Archive /> },
	{ value: "restore", label: "Restore", icon: <ArchiveRestore /> },
	{ value: "settings", label: "Settings", icon: <Settings2 /> },
] as const satisfies readonly { value: Tab; label: string; icon: ReactNode }[];

function BackupHeader({
	target,
	tab,
	onTab,
	removal,
}: {
	target: SyncTarget;
	tab: Tab;
	onTab: (tab: Tab) => void;
	removal: ReturnType<typeof useRemoveDestination>;
}) {
	const navigate = useNavigate();
	const isBackup = target.role === "backup";
	const status = useBackup(target.id).data?.status;
	return (
		<DestinationHeader
			section="backups"
			place={`target:${target.id}`}
			record={isBackup && status ? backupRecord([status]) : "cut"}
			brand={target.service.kind === "r2" ? "cloudflare" : "tailscale"}
			title={targetShortName(target)}
			titleHint={`${target.machine}: ${target.path.join(" / ") || "Bucket root"}`}
			actions={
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
							label: isBackup ? "Remove Backup…" : "Remove…",
							icon: <Trash2 />,
							destructive: true,
							disabled: removal.busy,
							onSelect: () => removal.ask(target),
						},
					]}
				/>
			}
			meta={isBackup && <HeldFigure target={target} />}
			tabs={
				isBackup && (
					<Segmented ruled={false} value={tab} onChange={onTab} label="Backup view" items={TABS} />
				)
			}
		/>
	);
}

/** What the open tab of a Backup shows. */
function BackupTab({
	target,
	tab,
	onTab,
	removal,
}: {
	target: SyncTarget;
	tab: Tab;
	onTab: (tab: Tab) => void;
	removal: ReturnType<typeof useRemoveDestination>;
}) {
	if (tab === "backup") {
		return (
			<BackupPanel target={target} onSettings={() => onTab("settings")}>
				<RunHistory target={target} />
			</BackupPanel>
		);
	}
	if (tab === "restore") {
		return <RestoreFromBackup target={target} />;
	}
	return (
		<>
			<FolderSettings target={target}>
				<RemoveRow
					target={target}
					onRemove={() => removal.remove(target)}
					busy={removal.busy || removal.removing}
				/>
			</FolderSettings>
			<JellyfinSection targetId={target.id} />
		</>
	);
}

/**
 * One Backup: how it stands and its runs, the two ways back from it, and where it is kept. One
 * without a role yet asks what it is for.
 */
export function BackupPage({ id, onRemoved }: { id: number; onRemoved: () => void }) {
	const targets = useSyncTargets();
	const [tab, setTab] = useState<Tab>("backup");
	const [sharing, setSharing] = useState<SyncTarget | null>(null);
	const removal = useRemoveDestination(onRemoved);
	const target = targets.data?.find((t) => t.id === id);
	if (!target) {
		return (
			<PlaceGone
				section="backups"
				what="Backups"
				read={targets}
				icon={<FolderX />}
				title="Backup removed"
			>
				It is no longer one of your Backups.
			</PlaceGone>
		);
	}
	// The dialog stays until it is closed: it may still say how the first sync went.
	if (target.role === "remoteLibrary" && sharing === null) {
		return <Navigate to="/remote" replace />;
	}
	return (
		<Screen header={<BackupHeader target={target} tab={tab} onTab={setTab} removal={removal} />}>
			{/* A failed action is said at the top of the page, above what it was done to. */}
			{removal.error && (
				<ErrorLine className={cn(PAGE_SIDES, "py-3")}>{String(removal.error)}</ErrorLine>
			)}
			{target.role === "backup" ? (
				<BackupTab target={target} tab={tab} onTab={setTab} removal={removal} />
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
		</Screen>
	);
}
