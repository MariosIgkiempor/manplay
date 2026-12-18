import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import {
	Archive,
	Folder,
	FolderOpen,
	History,
	KeyRound,
	LockKeyhole,
	Network,
	RefreshCw,
	Settings2,
	Trash2,
} from "lucide-react";
import { type ReactNode, useId, useState } from "react";
import { BackupPanel } from "#/components/backup-view.tsx";
import { ChooseRole } from "#/components/choose-role.tsx";
import { DestinationHeader, SettingLabel, UsageRing } from "#/components/destination-header.tsx";
import { HeaderMenu } from "#/components/header-menu.tsx";
import { HeldRemovals } from "#/components/held-removals.tsx";
import { HistoryList } from "#/components/history-list.tsx";
import { JellyfinSection } from "#/components/jellyfin-section.tsx";
import { Loaded } from "#/components/loaded.tsx";
import { ErrorLine, SectionHeading } from "#/components/page.tsx";
import { PlaceFrame, PlaceGone } from "#/components/place-page.tsx";
import { removalConsequence, useRemoveDestination } from "#/components/remove-destination.tsx";
import { SaveState } from "#/components/save-state.tsx";
import { SettingRow, SettingRows } from "#/components/setting-row.tsx";
import { JoinLibraryDialog } from "#/components/shared-library.tsx";
import { type SyncMode, SyncPanel } from "#/components/sync-summary.tsx";
import { ConfirmButton } from "#/components/ui/confirm-button.tsx";
import { Fact, Facts } from "#/components/ui/facts.tsx";
import { Input } from "#/components/ui/input.tsx";
import { Segmented } from "#/components/view-toggle.tsx";
import { type SyncTarget, type TargetRole, targetShortName, updateSyncTarget } from "#/lib/api.ts";
import { syncEntries } from "#/lib/history.ts";
import { useListMotion } from "#/lib/list-motion.ts";
import { PAGE_SECTIONS } from "#/lib/page-layout.ts";
import {
	useFileRemovals,
	useRestore,
	useSyncHistory,
	useSyncTargets,
	useTracks,
} from "#/lib/queries.ts";
import { useAutosave } from "#/lib/unsaved.tsx";

/** A text setting as a settings row: name and hint on the left, the field on the right. */
function Field({
	icon,
	label,
	hint,
	...props
}: {
	icon: ReactNode;
	label: string;
	hint?: ReactNode;
} & React.ComponentProps<typeof Input>) {
	const id = useId();
	return (
		<SettingRow
			label={
				<label htmlFor={id}>
					<SettingLabel icon={icon} title={label} hint={hint} />
				</label>
			}
		>
			<Input id={id} autoComplete="off" spellCheck={false} className="w-60" {...props} />
		</SettingRow>
	);
}

const MOVE_HINT = (
	<Facts label="Changing the folder re-uploads your library. Files at the old location stay.">
		<Fact tone="changed">Library uploads again</Fact>
		<Fact tone="kept">Old location untouched</Fact>
	</Facts>
);

const parsePath = (raw: string) =>
	raw
		.split("/")
		.map((s) => s.trim())
		.filter(Boolean);

function CredentialFields(p: {
	keyId: string;
	secret: string;
	incomplete: boolean;
	onKeyId: (v: string) => void;
	onSecret: (v: string) => void;
}) {
	return (
		<>
			<Field
				icon={<KeyRound />}
				label="Access Key ID"
				value={p.keyId}
				placeholder="Unchanged"
				onChange={(e) => p.onKeyId(e.target.value)}
			/>
			<Field
				icon={<LockKeyhole />}
				label="Secret Access Key"
				type="password"
				value={p.secret}
				placeholder="Unchanged"
				onChange={(e) => p.onSecret(e.target.value)}
				hint={
					p.incomplete
						? "Enter both the key ID and the secret to replace credentials."
						: "Leave both empty to keep the saved ones."
				}
			/>
		</>
	);
}

/** A destination's settings on their own, for the Export page's Settings of every destination. */
export function DestinationSettings({ target }: { target: SyncTarget }) {
	const removal = useRemoveDestination();
	return (
		<div key={target.id} className={PAGE_SECTIONS}>
			<SettingsForm target={target}>
				<RemoveRow
					target={target}
					onRemove={() => removal.remove(target)}
					busy={removal.busy || removal.removing}
				/>
			</SettingsForm>
			<JellyfinSection targetId={target.id} />
			{removal.error && <ErrorLine>{String(removal.error)}</ErrorLine>}
		</div>
	);
}

function SettingsForm({ target, children }: { target: SyncTarget; children?: ReactNode }) {
	const queryClient = useQueryClient();
	const storedPath = target.path.join(" / ");
	const [folder, setFolder] = useState(storedPath);
	const [keyId, setKeyId] = useState("");
	const [secret, setSecret] = useState("");

	const save = useMutation({
		mutationFn: updateSyncTarget,
		onSuccess: async (_, sent) => {
			// Only what was sent: anything typed while saving stays to be saved next.
			if (sent.keyId !== undefined) {
				setKeyId((k) => (k === sent.keyId ? "" : k));
				setSecret((v) => (v === sent.secret ? "" : v));
			}
			await queryClient.invalidateQueries({ queryKey: ["sync-targets"] });
		},
	});

	const id = target.id;
	const r2 = target.service.kind === "r2";
	const pathChanged = parsePath(folder).join("/") !== target.path.join("/");
	const credsChanged = r2 && (keyId.trim() !== "" || secret !== "");
	const credsIncomplete = credsChanged && (keyId.trim() === "" || secret === "");
	const autosave = useAutosave({
		label: `Settings of ${target.machine}`,
		value: { folder, keyId, secret },
		saved: { folder: storedPath, keyId: "", secret: "" },
		equal: (a, b) =>
			parsePath(a.folder).join("/") === parsePath(b.folder).join("/") &&
			a.keyId.trim() === b.keyId.trim() &&
			a.secret === b.secret,
		canSave: (v) => {
			const creds = r2 && (v.keyId.trim() !== "" || v.secret !== "");
			const partial = creds && (v.keyId.trim() === "" || v.secret === "");
			return !partial && (r2 || parsePath(v.folder).length > 0);
		},
		save: (v) => {
			const creds = r2 && (v.keyId.trim() !== "" || v.secret !== "");
			return save.mutateAsync({
				id,
				path: parsePath(v.folder),
				keyId: creds ? v.keyId : undefined,
				secret: creds ? v.secret : undefined,
			});
		},
	});

	return (
		<form
			className="space-y-3"
			onSubmit={(e) => {
				e.preventDefault();
				void autosave.flush();
			}}
		>
			<SettingRows title="Destination">
				<Field
					icon={<Folder />}
					label={r2 ? "Folder in bucket" : "Shared folder"}
					value={folder}
					placeholder={r2 ? "(bucket root)" : "Music / Backup"}
					onChange={(e) => setFolder(e.target.value)}
					hint={
						pathChanged
							? MOVE_HINT
							: r2
								? "Separate subfolders with /"
								: "The share, then subfolders, separated by /"
					}
				/>
				{r2 && (
					<CredentialFields
						keyId={keyId}
						secret={secret}
						incomplete={credsIncomplete}
						onKeyId={setKeyId}
						onSecret={setSecret}
					/>
				)}
				{children}
			</SettingRows>
			<SaveState
				status={autosave.status}
				error={autosave.error}
				invalid={r2 ? "Enter both credentials to save them" : "Choose a shared folder"}
			/>
		</form>
	);
}

function RemovalFacts({ target }: { target: SyncTarget }) {
	return (
		<Facts label={removalConsequence(target)}>
			<Fact tone="lost">{target.role === "backup" ? "Backing up here" : "Syncing here"}</Fact>
			<Fact tone="kept">Files there</Fact>
		</Facts>
	);
}

/** Removing the destination, as the last settings row. */
function RemoveRow({
	target,
	onRemove,
	busy,
}: {
	target: SyncTarget;
	onRemove: () => void;
	busy: boolean;
}) {
	return (
		<SettingRow
			label={
				<SettingLabel
					icon={<Trash2 className="text-destructive" />}
					title="Remove destination"
					hint={<RemovalFacts target={target} />}
				/>
			}
		>
			<ConfirmButton
				type="button"
				size="sm"
				variant="outline"
				className="border-destructive/40 text-destructive hover:bg-destructive/10"
				disabled={busy}
				destructive
				confirmLabel={`Remove ${targetShortName(target)}`}
				consequence={<RemovalFacts target={target} />}
				onConfirm={onRemove}
			>
				Remove
			</ConfirmButton>
		</SettingRow>
	);
}

type Tab = "main" | "history" | "settings";

/** What a destination's first tab is: the review of a sync, or how its Backup stands. */
const MAIN_TAB: Record<TargetRole, { label: string; icon: ReactNode }> = {
	remoteLibrary: { label: "Sync", icon: <RefreshCw /> },
	backup: { label: "Backup", icon: <Archive /> },
};

/** How much of the library a destination holds: a ring and `1,217/1,218`, the words on hover. */
function SyncedFigure({ synced, total }: { synced: number; total: number }) {
	const all = total > 0 && synced >= total;
	return (
		<UsageRing
			value={synced}
			total={total}
			tone="progress"
			hint={`${synced.toLocaleString()} of ${total.toLocaleString()} songs are here`}
		>
			{all ? "All songs" : `${synced.toLocaleString()}/${total.toLocaleString()}`}
		</UsageRing>
	);
}

/** A failed action, said at the top of the page; `flush` pages have no padding of their own. */
function ActionError({ error, flush }: { error: unknown; flush: boolean }) {
	if (!error) {
		return null;
	}
	return <ErrorLine className={flush ? "px-6 py-3" : undefined}>{String(error)}</ErrorLine>;
}

/** Above the files of the Remote Library: the removed songs whose removal waits for the user. */
function RemovedSongs() {
	const removals = useFileRemovals().data ?? [];
	const moveSongs = useListMotion();
	return (
		removals.length > 0 && (
			<div ref={moveSongs} className="space-y-3 border-b px-6 py-4">
				<SectionHeading title="Needs you" />
				<HeldRemovals removals={removals} />
			</div>
		)
	);
}

/** The runs that went to one destination. */
function TargetHistory({ target }: { target: SyncTarget }) {
	const history = useSyncHistory();
	return (
		<Loaded queries={[history]} what="this destination's history">
			{(runs) => (
				<HistoryList
					entries={syncEntries(runs.filter((r) => r.targetId === target.id))}
					empty={target.role === "backup" ? "Nothing backed up yet" : "Never synced"}
					titled={false}
				/>
			)}
		</Loaded>
	);
}

/** What the open tab shows, or the question what the destination is for. */
function TargetBody({
	target,
	tab,
	mode,
	onTab,
	onShare,
	removeRow,
}: {
	target: SyncTarget;
	tab: Tab;
	mode: SyncMode;
	onTab: (tab: Tab) => void;
	onShare: () => void;
	removeRow: ReactNode;
}) {
	const rejoin = useRestore().data?.rejoin ?? null;
	if (target.role === null) {
		// Its key is not in a Backup, and the settings show once it has a role.
		const needsKey = rejoin?.targetId === target.id && target.service.kind === "r2";
		return (
			<div className={PAGE_SECTIONS}>
				<ChooseRole target={target} onShare={onShare} />
				{needsKey && <SettingsForm target={target} />}
			</div>
		);
	}
	if (tab === "history") {
		return <TargetHistory target={target} />;
	}
	if (tab === "settings") {
		return (
			<div className={PAGE_SECTIONS}>
				<SettingsForm target={target}>{removeRow}</SettingsForm>
				<JellyfinSection targetId={target.id} />
			</div>
		);
	}
	return target.role === "backup" ? (
		<BackupPanel target={target} onSettings={() => onTab("settings")} />
	) : (
		<>
			<RemovedSongs />
			<SyncPanel key={mode} ids={[target.id]} mode={mode} variant="page" />
		</>
	);
}

/**
 * One machine/folder or bucket/folder. The Remote Library shows what a sync would do (read in the
 * background, so it shows at once), a Backup how it stands; both have their history and their
 * settings. One without a role yet asks what it is for.
 */
export function TargetPage({
	id,
	mode = "both",
	onRemoved,
}: {
	id: number;
	/** The direction the review starts ticked in, when a Pull or Push button led here. */
	mode?: SyncMode | undefined;
	onRemoved: () => void;
}) {
	const navigate = useNavigate();
	const targets = useSyncTargets();
	const tracks = useTracks();
	const [tab, setTab] = useState<Tab>("main");
	const [sharing, setSharing] = useState<SyncTarget | null>(null);
	const removal = useRemoveDestination(onRemoved);
	const target = targets.data?.find((t) => t.id === id);
	if (!target) {
		return (
			<PlaceGone
				section="export"
				what="destinations"
				read={targets}
				icon={<Network />}
				title="Destination removed"
			>
				It is no longer one of your destinations.
			</PlaceGone>
		);
	}
	const r2 = target.service.kind === "r2";
	const where = target.path.join(" / ") || "Bucket root";
	const { role } = target;
	// The review runs to the page's edges; everything else is padded.
	const flush = role === "remoteLibrary" && tab === "main";
	return (
		<PlaceFrame
			flush={flush}
			header={
				<DestinationHeader
					section="export"
					place={`target:${id}`}
					brand={r2 ? "cloudflare" : "tailscale"}
					title={targetShortName(target)}
					actions={
						<HeaderMenu
							size="sm"
							entries={[
								{
									label: "Browse files",
									icon: <FolderOpen />,
									onSelect: () => void navigate({ to: "/files", search: { target: id } }),
								},
								"separator",
								{
									label: "Remove destination…",
									icon: <Trash2 />,
									destructive: true,
									disabled: removal.busy,
									onSelect: () => removal.ask(target),
								},
							]}
						/>
					}
					titleHint={`${target.machine}: ${where}`}
					meta={
						role !== null &&
						tracks.data && <SyncedFigure synced={target.syncedTracks} total={tracks.data.length} />
					}
					tabs={
						role !== null && (
							<Segmented
								ruled={false}
								value={tab}
								onChange={setTab}
								label="Destination view"
								items={[
									{ value: "main", ...MAIN_TAB[role] },
									{ value: "history", label: "History", icon: <History /> },
									{ value: "settings", label: "Settings", icon: <Settings2 /> },
								]}
							/>
						)
					}
				/>
			}
		>
			{/* A failed action is said at the top of the page, above what it was done to. */}
			<ActionError error={removal.error} flush={flush} />
			<TargetBody
				key={id}
				target={target}
				tab={tab}
				mode={mode}
				onTab={setTab}
				onShare={() => setSharing(target)}
				removeRow={
					<RemoveRow
						target={target}
						onRemove={() => removal.remove(target)}
						busy={removal.busy || removal.removing}
					/>
				}
			/>
			{sharing && (
				<JoinLibraryDialog
					place={{ kind: "target", target: sharing }}
					onClose={() => setSharing(null)}
				/>
			)}
			{removal.dialog}
		</PlaceFrame>
	);
}
