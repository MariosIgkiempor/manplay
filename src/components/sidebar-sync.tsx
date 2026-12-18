import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import {
	ArrowRight,
	Check,
	CloudUpload,
	Download,
	Eject,
	FolderOpen,
	FolderSync,
	Loader2,
	RefreshCw,
	Trash2,
	TriangleAlert,
	Upload,
	Users,
} from "lucide-react";
import type { ReactNode } from "react";
import { BackupMark } from "#/components/backup-view.tsx";
import { type Brand, BrandIcon } from "#/components/brand-icon.tsx";
import { RowMenu } from "#/components/menu.tsx";
import { useRemoveDestination } from "#/components/remove-destination.tsx";
import { AddButton } from "#/components/sidebar-create.tsx";
import { GroupHeading, RowTrailing, SectionLabel } from "#/components/sidebar-parts.tsx";
import {
	CHILD_PAD,
	HOVER_ACTION,
	HOVER_END,
	pageRow,
	rowBase,
	rowClass,
	UNDER_HOVER_END,
	useRowMatch,
} from "#/components/sidebar-row.ts";
import { type SyncKind, useSyncActions } from "#/context/sync-actions-context.ts";
import { useSyncProgress } from "#/context/sync-progress-context.ts";
import {
	type ImportFolder,
	type SyncTarget,
	targetShortName,
	type UsbDrive,
	usbEject,
} from "#/lib/api.ts";
import { syncedByHand } from "#/lib/destination-role.ts";
import { compactCount as compact, formatBytes } from "#/lib/format.ts";
import { folderBrand, folderName } from "#/lib/import-folders.ts";
import { LIST_GROUP } from "#/lib/list-motion.ts";
import {
	useBackup,
	useBackupNow,
	useClashes,
	useLibrarySyncStatus,
	useSyncScans,
	useSyncTargets,
} from "#/lib/queries.ts";
import { CLASHES_ANCHOR } from "#/lib/settings-sections.ts";
import { type GroupRows, groupRows, rowsShown } from "#/lib/sidebar-hold.ts";
import { type DestinationStatus, destinationStatus } from "#/lib/sync-status.ts";
import { type TourTarget, tourTarget } from "#/lib/tutorial-script.ts";
import { useAddImportFolder, useImportFolders, useImportNewCount } from "#/lib/use-import.ts";
import { useStoredFlag } from "#/lib/use-pane-width.ts";
import { useRekordbox } from "#/lib/use-rekordbox.ts";
import { useUsbDrives } from "#/lib/use-usb.ts";
import { cn } from "#/lib/utils.ts";

const iconButton =
	"grid size-6 shrink-0 place-items-center rounded text-muted-foreground outline-none transition-colors hover:bg-background/60 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/60 disabled:pointer-events-none disabled:opacity-40 [&_svg]:size-3.5";

const ACTIONS: { kind: SyncKind; label: string; icon: ReactNode }[] = [
	{ kind: "pull", label: "Review pull", icon: <Download /> },
	{ kind: "push", label: "Review push", icon: <CloudUpload /> },
	{ kind: "sync", label: "Sync", icon: <RefreshCw /> },
];

/** Pull, push and sync, one click from anywhere; each opens its review before changing anything. */
function QuickActions() {
	const { start } = useSyncActions();
	const busy = useSyncProgress().size > 0;
	const none = syncedByHand(useSyncTargets().data ?? []).length === 0;
	return (
		<div className="flex items-center gap-0.5">
			{ACTIONS.map((a) => (
				<button
					key={a.kind}
					type="button"
					aria-label={a.label}
					data-hint={none ? `${a.label} (share a library first)` : a.label}
					disabled={busy || none}
					onClick={() => start(a.kind)}
					className={iconButton}
				>
					{a.icon}
				</button>
			))}
		</div>
	);
}

/**
 * A source or destination: opens its page. Its state sits at the right end, lined up with every
 * row's count; its hover action (Browse files, Eject) takes that spot while hovered.
 */
function ChildRow({
	brand,
	label,
	title,
	active,
	dim,
	shared,
	trailing,
	hoverAction,
	tour,
	onOpen,
}: {
	brand: Brand;
	label: string;
	title?: string;
	active: boolean;
	/** Switched off: shown, but quieter. */
	dim?: boolean;
	/** Holds the shared library: a small mark on the icon's corner. */
	shared?: boolean;
	trailing?: ReactNode;
	/** A button shown over the trailing state while the row is hovered. */
	hoverAction?: ReactNode;
	tour?: TourTarget;
	onOpen: () => void;
}) {
	return (
		<div className={cn("group/row relative", rowClass(active))}>
			<button
				type="button"
				data-hint={title ?? label}
				{...pageRow(label)}
				{...(tour === undefined ? {} : tourTarget(tour))}
				onClick={onOpen}
				className={cn(rowBase, "text-left outline-none", dim && "opacity-60")}
				style={{ paddingLeft: `${CHILD_PAD}px` }}
			>
				<span className="-my-0.5 relative shrink-0">
					<BrandIcon brand={brand} className="size-5 rounded-[5px] ring-0" />
					{shared && <SharedMark />}
				</span>
				<span className="min-w-0 truncate">{label}</span>
				{trailing && (
					<RowTrailing className={cn(hoverAction !== undefined && UNDER_HOVER_END)}>
						{trailing}
					</RowTrailing>
				)}
			</button>
			{hoverAction}
		</div>
	);
}

/** That a destination holds the shared library, as a dot with people on the icon's top-left. */
function SharedMark() {
	return (
		<span
			role="img"
			aria-label="Shared library"
			data-hint="Shared library: tags, playlists and analysis sync through here"
			className="-top-1 -left-1 absolute grid size-3 place-items-center rounded-full bg-primary text-primary-foreground ring-2 ring-canvas"
		>
			<Users className="size-2" strokeWidth={3} />
		</span>
	);
}

/** Browse files on a destination, shown over its state while the row is hovered. */
function BrowseButton({ target, label }: { target: number; label: string }) {
	return (
		<Link
			to="/files"
			search={{ target }}
			aria-label={`Browse files on ${label}`}
			data-hint="Browse files"
			className={cn(iconButton, "size-5", HOVER_END)}
		>
			<FolderOpen />
		</Link>
	);
}

/** Ejects a drive, shown over its free space while the row is hovered; leaves its page once gone. */
function EjectButton({ drive }: { drive: UsbDrive }) {
	const queryClient = useQueryClient();
	const navigate = useNavigate();
	const matchRoute = useRowMatch();
	const onItsPage = Boolean(matchRoute({ to: "/export/usb", search: { mount: drive.mount } }));
	const eject = useMutation({
		mutationFn: () => usbEject(drive.mount),
		onSuccess: async () => {
			if (onItsPage) {
				await navigate({ to: "/export" });
			}
			await queryClient.invalidateQueries({ queryKey: ["usb-drives"] });
		},
	});
	const failed = eject.isError ? `Could not eject: ${String(eject.error)}` : null;
	return (
		<button
			type="button"
			aria-label={failed ?? `Eject ${drive.name}`}
			data-hint={failed ?? "Eject"}
			disabled={eject.isPending}
			{...tourTarget("usb-eject")}
			onClick={() => eject.mutate()}
			className={cn(
				iconButton,
				"size-5",
				HOVER_END,
				failed && "text-destructive opacity-100",
				eject.isPending && "opacity-100",
			)}
		>
			{eject.isPending ? (
				<Loader2 className="animate-spin motion-reduce:animate-none" />
			) : (
				<Eject />
			)}
		</button>
	);
}

/** Songs waiting to be imported, as ↓N like a destination's songs to pull. */
function PendingCount({ count, what }: { count: number | null; what: string }) {
	if (count === null || count === 0) {
		return null;
	}
	return (
		<span data-hint={`${count.toLocaleString()} ${what}`} className="text-success">
			↓{compact(count)}
		</span>
	);
}

function ImportItems({ rows }: { rows: GroupRows }) {
	const folders = useImportFolders().data ?? [];
	const matchRoute = useRowMatch();
	const onPage = matchRoute({ to: "/import/$folderId" });
	// The URL holds the id as text; compare it as a number.
	const isOpenPage = (f: ImportFolder) => onPage !== false && Number(onPage.folderId) === f.id;
	return (
		<>
			{rowsShown(rows, folders, isOpenPage).map((f) => (
				<ImportFolderItem key={f.id} folder={f} />
			))}
		</>
	);
}

function ImportFolderItem({ folder }: { folder: ImportFolder }) {
	const navigate = useNavigate();
	const matchRoute = useRowMatch();
	const found = useImportNewCount(folder);
	const params = { folderId: folder.id };
	// The URL holds the id as text; compare it as a number.
	const onItsPage = matchRoute({ to: "/import/$folderId" });
	return (
		<ChildRow
			brand={folderBrand(folder.path)}
			label={folderName(folder.path)}
			title={folder.path}
			active={onItsPage !== false && Number(onItsPage.folderId) === folder.id}
			dim={!folder.enabled}
			trailing={folder.enabled ? <PendingCount count={found} what="new songs found" /> : "Off"}
			onOpen={() => void navigate({ to: "/import/$folderId", params })}
		/>
	);
}

/** A destination's state at the end of its row: what a sync would do, or how its Backup stands. */
function TargetState({ target, scan }: { target: SyncTarget; scan: DestinationStatus | null }) {
	const backup = useBackup(target.id).data;
	if (target.role === "backup") {
		return backup ? <BackupMark status={backup.status} /> : null;
	}
	return target.role === null ? "Set up" : <ScanIndicator status={scan} />;
}

const SCAN_TEXT: Record<DestinationStatus["kind"], string> = {
	scanning: "Reading the destination…",
	waiting: "Waiting to be read",
	error: "Could not be read",
	upToDate: "Up to date",
	needsYou: "Needs you",
	onTheirOwn: "Syncing on its own",
	changes: "Changes to sync",
};

/** How the destination compares with the library, from its last background read. */
function ScanIndicator({ status }: { status: DestinationStatus | null }) {
	if (status === null || status.kind === "waiting") {
		return null;
	}
	if (status.kind === "scanning") {
		return (
			<Loader2
				role="img"
				aria-label={SCAN_TEXT.scanning}
				className="size-3.5 animate-spin text-muted-foreground motion-reduce:animate-none"
			/>
		);
	}
	if (status.kind === "error") {
		return (
			<span
				role="img"
				aria-label={`${SCAN_TEXT.error}: ${status.message}`}
				data-hint={status.message}
			>
				<TriangleAlert className="size-3.5 text-destructive" />
			</span>
		);
	}
	if (status.kind === "upToDate") {
		return (
			<span role="img" aria-label={SCAN_TEXT.upToDate} data-hint={SCAN_TEXT.upToDate}>
				<Check className="size-3.5 text-success" />
			</span>
		);
	}
	if (status.kind === "needsYou") {
		return <NeedsYouCount files={status.files} />;
	}
	if (status.kind === "onTheirOwn") {
		return <OnTheirOwn files={status.files} />;
	}
	return <PendingChanges toPull={status.toPull} toPush={status.toPush} />;
}

/** The Remote Library: how many files wait for the user. */
function NeedsYouCount({ files }: { files: number }) {
	const hint = `${files.toLocaleString()} ${files === 1 ? "file needs" : "files need"} you`;
	return (
		<span data-hint={hint} className="text-warning">
			{compact(files)}
			<span className="sr-only"> need you</span>
		</span>
	);
}

/** The Remote Library: changes that sync on their own, with nothing to decide. */
function OnTheirOwn({ files }: { files: number }) {
	const hint = `${files.toLocaleString()} ${files === 1 ? "change syncs on its" : "changes sync on their"} own`;
	return (
		<span role="img" aria-label={SCAN_TEXT.onTheirOwn} data-hint={hint}>
			<RefreshCw className="size-3.5 text-muted-foreground" />
		</span>
	);
}

/** What a sync would bring and send. */
function PendingChanges({ toPull, toPush }: { toPull: number; toPush: number }) {
	const parts = [
		toPull > 0 && `${toPull.toLocaleString()} to pull`,
		toPush > 0 && `${toPush.toLocaleString()} to push`,
	].filter(Boolean);
	return (
		<span data-hint={parts.join(", ")} className="flex items-center gap-1.5">
			{toPull > 0 && <span className="text-success">↓{compact(toPull)}</span>}
			{toPush > 0 && <span className="text-primary">↑{compact(toPush)}</span>}
		</span>
	);
}

function ExportItems({ rows }: { rows: GroupRows }) {
	const navigate = useNavigate();
	const matchRoute = useRowMatch();
	const scans = useSyncScans().data;
	const paused = useLibrarySyncStatus().data?.auto === false;
	const targets = useSyncTargets().data ?? [];
	const drives = useUsbDrives().data ?? [];
	const rekordbox = useRekordbox().status.data;
	const progress = useSyncProgress();
	const syncing = new Set([...progress.values()].map((p) => p.targetId));
	const { start } = useSyncActions();
	const backupNow = useBackupNow();
	const matchTarget = matchRoute({ to: "/export/$targetId", fuzzy: true });
	// Off its page once it is gone.
	const removal = useRemoveDestination((t) => {
		if (matchTarget && Number(matchTarget.targetId) === t.id) {
			void navigate({ to: "/export" });
		}
	});
	return (
		<>
			{rowsShown(
				rows,
				targets,
				(t) => matchTarget !== false && Number(matchTarget.targetId) === t.id,
			).map((t) => {
				const status = destinationStatus(scans, t.id, paused);
				const open = () => void navigate({ to: "/export/$targetId", params: { targetId: t.id } });
				return (
					<RowMenu
						key={t.id}
						label={targetShortName(t)}
						items={[
							{ label: "Open", icon: <ArrowRight />, onSelect: open },
							{
								label: "Browse files",
								icon: <FolderOpen />,
								onSelect: () => void navigate({ to: "/files", search: { target: t.id } }),
							},
							...(t.role === "remoteLibrary"
								? [
										{
											label: "Sync…",
											icon: <RefreshCw />,
											disabled: syncing.size > 0,
											onSelect: () => start("sync", [t.id]),
										},
									]
								: []),
							...(t.role === "backup"
								? [
										{
											label: "Back up now",
											icon: <FolderSync />,
											onSelect: () => backupNow.mutate(t.id),
										},
									]
								: []),
							"separator",
							{
								label: "Remove destination…",
								icon: <Trash2 />,
								destructive: true,
								disabled: removal.busy,
								onSelect: () => removal.ask(t),
							},
						]}
					>
						<ChildRow
							brand={t.service.kind === "r2" ? "cloudflare" : "tailscale"}
							label={targetShortName(t)}
							title={`${t.machine}: ${t.path.join(" / ") || "bucket root"}`}
							// The URL holds the id as text; compare it as a number.
							active={matchTarget !== false && Number(matchTarget.targetId) === t.id}
							hoverAction={<BrowseButton target={t.id} label={targetShortName(t)} />}
							shared={t.role === "remoteLibrary"}
							trailing={
								syncing.has(t.id) ? (
									<span
										role="img"
										aria-label="Syncing"
										className="block size-2 animate-pulse rounded-full bg-primary"
									/>
								) : (
									<TargetState target={t} scan={status} />
								)
							}
							onOpen={open}
						/>
					</RowMenu>
				);
			})}
			{removal.dialog}
			{rowsShown(rows, rekordbox?.path ? [rekordbox.path] : [], () =>
				Boolean(matchRoute({ to: "/export/rekordbox" })),
			).map((path) => (
				<ChildRow
					key={path}
					brand="rekordbox"
					label="rekordbox XML"
					title={path}
					active={Boolean(matchRoute({ to: "/export/rekordbox" }))}
					onOpen={() => void navigate({ to: "/export/rekordbox" })}
				/>
			))}
			{rowsShown(rows, drives, (d) =>
				Boolean(matchRoute({ to: "/export/usb", search: { mount: d.mount } })),
			).map((d) => (
				<ChildRow
					key={d.mount}
					brand="usb"
					label={d.name}
					title={`${d.name}, ${formatBytes(d.freeBytes)} free`}
					active={Boolean(matchRoute({ to: "/export/usb", search: { mount: d.mount } }))}
					trailing={formatBytes(d.freeBytes)}
					hoverAction={<EjectButton drive={d} />}
					tour="usb-drive"
					onOpen={() => void navigate({ to: "/export/usb", search: { mount: d.mount } })}
				/>
			))}
		</>
	);
}

/** Items with the same name on two sides, with their count; opens them in Settings. */
function ClashesRow() {
	const count = useClashes().data?.length ?? 0;
	const inLibrary = useSyncTargets().data?.some((t) => t.role === "remoteLibrary") ?? false;
	if (!inLibrary || count === 0) {
		return null;
	}
	return (
		<div className={rowClass(false)}>
			{/* Lands on the clashes themselves, far down the Library settings, not at their top. */}
			<Link
				to="/settings"
				search={{ section: "library" }}
				hash={CLASHES_ANCHOR}
				className={cn(rowBase, "text-left outline-none")}
			>
				<TriangleAlert className="size-4 shrink-0 text-warning" />
				<span className="truncate">Clashes</span>
				<RowTrailing>
					<span className="text-warning">{compact(count)}</span>
				</RowTrailing>
			</Link>
		</div>
	);
}

/**
 * Import and Export with their sources and destinations folded under them, and pull, push and
 * sync on the heading. Choosing a source or destination opens its page.
 */
export function SidebarSync() {
	const navigate = useNavigate();
	const addFolder = useAddImportFolder();
	const [importClosed, setImportClosed] = useStoredFlag("manplay.sidebar.importClosed");
	const [exportClosed, setExportClosed] = useStoredFlag("manplay.sidebar.exportClosed");
	const matchRoute = useRowMatch();
	const importRows = groupRows(!importClosed, Boolean(matchRoute({ to: "/import/$folderId" })));
	const exportRows = groupRows(
		!exportClosed,
		Boolean(
			matchRoute({ to: "/export/$targetId", fuzzy: true }) || matchRoute({ to: "/export/usb" }),
		),
	);
	return (
		<section {...LIST_GROUP} className="space-y-0.5">
			<SectionLabel action={<QuickActions />}>Sync</SectionLabel>
			<ClashesRow />
			<GroupHeading
				to="/import"
				label="Import"
				icon={<Download />}
				open={!importClosed}
				shown={importRows !== "none"}
				onToggle={() => setImportClosed(!importClosed)}
				action={
					<AddButton
						label="Add import folder"
						onClick={() =>
							addFolder.mutate(undefined, {
								onSuccess: (f) =>
									f && void navigate({ to: "/import/$folderId", params: { folderId: f.id } }),
							})
						}
						className={HOVER_ACTION}
					/>
				}
			/>
			<ImportItems rows={importRows} />
			<GroupHeading
				to="/export"
				label="Export"
				icon={<Upload />}
				open={!exportClosed}
				shown={exportRows !== "none"}
				onToggle={() => setExportClosed(!exportClosed)}
				action={
					<AddButton
						label="Add destination"
						tour="destination-add"
						onClick={() => void navigate({ to: "/export/add", search: {} })}
						className={HOVER_ACTION}
					/>
				}
			/>
			<ExportItems rows={exportRows} />
		</section>
	);
}
