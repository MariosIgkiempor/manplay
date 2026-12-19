import { Link, useNavigate } from "@tanstack/react-router";
import {
	Archive,
	ArrowRight,
	Check,
	Download,
	FolderOpen,
	FolderSync,
	ListChecks,
	Loader2,
	Pause,
	Play,
	RefreshCw,
	Trash2,
	TriangleAlert,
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
	ICON_BUTTON,
	pageRow,
	rowBase,
	rowClass,
	UNDER_HOVER_END,
	useRowMatch,
} from "#/components/sidebar-row.ts";
import { type ImportFolder, type SyncTarget, targetShortName } from "#/lib/api.ts";
import { compactCount as compact } from "#/lib/format.ts";
import { folderBrand, folderName } from "#/lib/import-folders.ts";
import { LIST_GROUP } from "#/lib/list-motion.ts";
import {
	useBackup,
	useBackupNow,
	useDevice,
	useLibrarySyncStatus,
	useSetLibraryAuto,
	useSyncLibraryNow,
	useSyncTargets,
} from "#/lib/queries.ts";
import { type RemoteState, remoteStateText } from "#/lib/remote-library.ts";
import { type GroupRows, groupRows, rowsShown } from "#/lib/sidebar-hold.ts";
import { type TourTarget, tourTarget } from "#/lib/tutorial-script.ts";
import { useAddImportFolder, useImportFolders, useImportNewCount } from "#/lib/use-import.ts";
import { useStoredFlag } from "#/lib/use-pane-width.ts";
import { type JoinedLibrary, useRemoteLibrary, useRemoteState } from "#/lib/use-remote-library.ts";
import { cn } from "#/lib/utils.ts";

/**
 * A source, Backup or drive: opens its page. Its state sits at the right end, lined up with
 * every row's count; its hover action (Browse files, Eject) takes that spot while hovered.
 */
export function ChildRow({
	brand,
	label,
	title,
	active,
	dim,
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
				<span className="-my-0.5 shrink-0">
					<BrandIcon brand={brand} className="size-5 rounded-[5px] ring-0" />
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

/** Browse files there, shown over its state while the row is hovered. */
function BrowseButton({ target, label }: { target: number; label: string }) {
	return (
		<Link
			to="/files"
			search={{ target }}
			aria-label={`Browse files on ${label}`}
			data-hint="Browse files"
			className={cn(ICON_BUTTON, "size-5", HOVER_END)}
		>
			<FolderOpen />
		</Link>
	);
}

/** Songs waiting to be imported, as ↓N. */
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

/** How the Remote Library stands, at the end of its row. */
function RemoteMark({ state }: { state: RemoteState }) {
	const text = remoteStateText(state);
	switch (state.kind) {
		case "syncing":
			return (
				<span
					role="img"
					aria-label={text}
					data-hint={text}
					className="block size-2 animate-pulse rounded-full bg-primary motion-reduce:animate-none"
				/>
			);
		case "needsYou":
			return (
				<span data-hint={text} className="text-warning">
					<span aria-hidden="true">{compact(state.count)}</span>
					<span className="sr-only">{text}</span>
				</span>
			);
		case "reading":
			return (
				<Loader2
					role="img"
					aria-label={text}
					className="size-3.5 animate-spin text-muted-foreground motion-reduce:animate-none"
				/>
			);
		case "paused":
			return <span data-hint={text}>Paused</span>;
		case "error":
			return (
				<span role="img" aria-label={`${text}: ${state.message}`} data-hint={state.message}>
					<TriangleAlert className="size-3.5 text-destructive" />
				</span>
			);
		case "onTheirOwn":
			return (
				<span role="img" aria-label={text} data-hint={text}>
					<RefreshCw className="size-3.5 text-muted-foreground" />
				</span>
			);
		case "inSync":
			return (
				<span role="img" aria-label={text} data-hint={text}>
					<Check className="size-3.5 text-success" />
				</span>
			);
	}
}

/** The Remote Library's row; outside one, the way to share or join a library. */
function RemoteRow() {
	const active = Boolean(useRowMatch()({ to: "/remote", fuzzy: true }));
	const library = useRemoteLibrary();
	const label = library === null ? "Share a library…" : "Remote Library";
	const row = (hoverAction?: ReactNode, trailing?: ReactNode) => (
		<div className={cn("group/row relative", rowClass(active))}>
			<Link to="/remote" className={cn(rowBase, "outline-none")} {...pageRow(label)}>
				<Users className="size-4 shrink-0" />
				<span className="truncate">{label}</span>
				{trailing && (
					<RowTrailing className={cn(hoverAction && UNDER_HOVER_END)}>{trailing}</RowTrailing>
				)}
			</Link>
			{hoverAction}
		</div>
	);
	return library ? <JoinedRemoteRow library={library} row={row} /> : row();
}

function JoinedRemoteRow({
	library,
	row,
}: {
	library: JoinedLibrary;
	row: (hoverAction: ReactNode, trailing: ReactNode) => ReactNode;
}) {
	const navigate = useNavigate();
	const state = useRemoteState();
	const syncNow = useSyncLibraryNow();
	const setAuto = useSetLibraryAuto();
	const paused = useLibrarySyncStatus().data?.auto === false;
	const hasFiles = useDevice().songs === "folder";
	const target = library.place?.kind === "target" ? library.place.target : null;
	return (
		<RowMenu
			label="Remote Library"
			items={[
				{ label: "Open", icon: <ArrowRight />, onSelect: () => void navigate({ to: "/remote" }) },
				{
					label: "Sync now",
					icon: <RefreshCw />,
					disabled: syncNow.isPending,
					onSelect: () => syncNow.mutate(),
				},
				...(target && hasFiles
					? [
							{
								label: "Review before syncing…",
								icon: <ListChecks />,
								onSelect: () => void navigate({ to: "/remote", search: { review: "both" } }),
							},
						]
					: []),
				...(target
					? [
							{
								label: "Browse files",
								icon: <FolderOpen />,
								onSelect: () => void navigate({ to: "/files", search: { target: target.id } }),
							},
						]
					: []),
				...(hasFiles
					? [
							{
								label: paused ? "Resume on this device" : "Pause on this device",
								icon: paused ? <Play /> : <Pause />,
								disabled: setAuto.isPending,
								onSelect: () => setAuto.mutate(paused),
							},
						]
					: []),
			]}
		>
			{row(
				target && <BrowseButton target={target.id} label="the Remote Library" />,
				<RemoteMark state={state} />,
			)}
		</RowMenu>
	);
}

/** How a Backup stands, at the end of its row; "Set up" while nobody chose what the folder is for. */
function BackupState({ target }: { target: SyncTarget }) {
	const backup = useBackup(target.id).data;
	if (target.role === null) {
		return "Set up";
	}
	return backup ? <BackupMark status={backup.status} /> : null;
}

function BackupItems({ rows, openId }: { rows: GroupRows; openId: number | null }) {
	const navigate = useNavigate();
	const backups = (useSyncTargets().data ?? []).filter((t) => t.role !== "remoteLibrary");
	const backupNow = useBackupNow();
	// Off its page once it is gone.
	const removal = useRemoveDestination((t) => {
		if (openId === t.id) {
			void navigate({ to: "/backups" });
		}
	});
	return (
		<>
			{rowsShown(rows, backups, (t) => openId === t.id).map((t) => {
				const open = () => void navigate({ to: "/backups/$targetId", params: { targetId: t.id } });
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
								label: "Remove…",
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
							active={openId === t.id}
							hoverAction={<BrowseButton target={t.id} label={targetShortName(t)} />}
							trailing={<BackupState target={t} />}
							onOpen={open}
						/>
					</RowMenu>
				);
			})}
			{removal.dialog}
		</>
	);
}

/** Backups with each one folded under them. A device that streams its songs makes none. */
function BackupsGroup() {
	const navigate = useNavigate();
	const [closed, setClosed] = useStoredFlag("manplay.sidebar.backupsClosed");
	const onPage = useRowMatch()({ to: "/backups/$targetId" });
	// The URL holds the id as text; compare it as a number.
	const openId = onPage === false ? null : Number(onPage.targetId);
	const rows = groupRows(!closed, openId !== null);
	if (useDevice().songs === "streamed") {
		return null;
	}
	return (
		<>
			<GroupHeading
				to="/backups"
				label="Backups"
				icon={<Archive />}
				open={!closed}
				shown={rows !== "none"}
				onToggle={() => setClosed(!closed)}
				action={
					<AddButton
						label="New Backup"
						tour="backup-add"
						onClick={() => void navigate({ to: "/backups/add", search: {} })}
						className={HOVER_ACTION}
					/>
				}
			/>
			<BackupItems rows={rows} openId={openId} />
		</>
	);
}

function ImportGroup() {
	const navigate = useNavigate();
	const addFolder = useAddImportFolder();
	const [closed, setClosed] = useStoredFlag("manplay.sidebar.importClosed");
	const rows = groupRows(!closed, Boolean(useRowMatch()({ to: "/import/$folderId" })));
	return (
		<>
			<GroupHeading
				to="/import"
				label="Import"
				icon={<Download />}
				open={!closed}
				shown={rows !== "none"}
				onToggle={() => setClosed(!closed)}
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
			<ImportItems rows={rows} />
		</>
	);
}

/**
 * Everything that moves songs between this device and somewhere else: the Remote Library, the
 * Backups and the folders songs are imported from. Each row says how it stands and opens its page.
 */
export function SidebarSync() {
	return (
		<section {...LIST_GROUP} className="space-y-0.5">
			<SectionLabel>Sync</SectionLabel>
			<RemoteRow />
			<BackupsGroup />
			<ImportGroup />
		</section>
	);
}
