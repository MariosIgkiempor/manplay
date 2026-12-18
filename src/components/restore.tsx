import { useQueryClient } from "@tanstack/react-query";
import { relaunch } from "@tauri-apps/plugin-process";
import {
	ArchiveRestore,
	Check,
	CircleCheck,
	Database,
	FolderOpen,
	Loader2,
	Music,
	RotateCcw,
	TriangleAlert,
	Undo2,
	Users,
} from "lucide-react";
import { type ReactNode, useId, useState } from "react";
import { SettingLabel } from "#/components/destination-header.tsx";
import { FailureList } from "#/components/failure-list.tsx";
import { FormFooter } from "#/components/form-frame.tsx";
import { FrameSection } from "#/components/frame.tsx";
import { Loaded } from "#/components/loaded.tsx";
import { EmptyState, ErrorLine } from "#/components/page.tsx";
import { ProgressBar } from "#/components/progress-pill.tsx";
import { SettingRow, SettingRows } from "#/components/setting-row.tsx";
import { Button } from "#/components/ui/button.tsx";
import { ConfirmButton } from "#/components/ui/confirm-button.tsx";
import { Fact, Facts } from "#/components/ui/facts.tsx";
import { SearchField } from "#/components/ui/search-field.tsx";
import { Select } from "#/components/ui/select.tsx";
import { useActionState } from "#/lib/action-state.ts";
import {
	type Aside,
	type BackupOwner,
	type CopyName,
	type DatabaseCopy,
	pickRestoreFolder,
	type RestoreCounts,
	type RestoreState,
	type RestoreView,
	type StartedRestore,
	type SyncTarget,
	startRestore,
	targetShortName,
} from "#/lib/api.ts";
import { formatBytes } from "#/lib/format.ts";
import { TRASH } from "#/lib/platform.ts";
import {
	useBackup,
	useDevice,
	useDismissRestored,
	useLibraryHome,
	useLibraryRoot,
	useRestore,
	useRestoreContents,
	useRetryRestore,
	useStartLibraryRestore,
	useStopRestore,
	useTakeOverBackup,
	useTracks,
} from "#/lib/queries.ts";
import {
	asideName,
	copyLabel,
	countsParts,
	findAside,
	type RestorePlacing,
	type RestoreStanding,
	restoreStanding,
} from "#/lib/restore-status.ts";
import { cn } from "#/lib/utils.ts";

const TONE_ICON: Record<RestoreStanding["tone"], { icon: ReactNode; className: string }> = {
	busy: {
		icon: <Loader2 className="animate-spin motion-reduce:animate-none" />,
		className: "text-muted-foreground",
	},
	ok: { icon: <CircleCheck />, className: "text-success" },
	warning: { icon: <TriangleAlert />, className: "text-warning" },
};

// ---- a restore that goes on --------------------------------------------------------------------

function StopButton() {
	const stop = useStopRestore();
	return (
		<ConfirmButton
			size="sm"
			variant="outline"
			disabled={stop.isPending}
			confirmLabel="Stop restoring"
			consequence={
				<Facts>
					<Fact tone="kept">Your library stays as it is</Fact>
					<Fact tone="kept">Nothing was put in your music folder</Fact>
				</Facts>
			}
			onConfirm={() => stop.mutate()}
		>
			Stop…
		</ConfirmButton>
	);
}

function RestoreButtons({ state }: { state: RestoreState }) {
	const retry = useRetryRestore();
	const again = (label: string) => (
		<Button size="sm" variant="outline" disabled={retry.isPending} onClick={() => retry.mutate()}>
			<RotateCcw /> {label}
		</Button>
	);
	return (
		<>
			<StopButton />
			{state.kind === "failed" && again("Try again")}
			{state.kind === "waitingForRestart" && state.counts.failed > 0 && again("Look again")}
			{state.kind === "waitingForRestart" && (
				<Button size="sm" onClick={() => void relaunch()}>
					Restart now
				</Button>
			)}
		</>
	);
}

/** How many songs a restore has in the library folder, and how they got there. */
function SongsRow({ counts, placing }: { counts: RestoreCounts; placing: RestorePlacing }) {
	const here = counts.downloaded + counts.alreadyHere;
	return (
		<SettingRow
			label={
				<SettingLabel
					icon={<Music />}
					title="Songs"
					hint={countsParts(counts, placing).join(", ") || "None in this copy"}
				/>
			}
		>
			<span className="text-sm tabular-nums">{here.toLocaleString()}</span>
		</SettingRow>
	);
}

/** The whole restore that goes on now: how far it is, and what it leaves to the user. */
export function RestoreProgress({ view }: { view: RestoreView }) {
	const standing = restoreStanding(view.state);
	if (standing === null) {
		return null;
	}
	const { icon, className } = TONE_ICON[standing.tone];
	const { state } = view;
	return (
		<div className="space-y-3">
			<FrameSection title="Restoring your library" wellClassName="px-4">
				<SettingRow
					label={
						<span aria-live="polite">
							<SettingLabel
								icon={<span className={className}>{icon}</span>}
								title={standing.title}
								hint={standing.detail}
							/>
						</span>
					}
				>
					<RestoreButtons state={state} />
				</SettingRow>
				{state.kind === "downloading" && (
					<div className="space-y-1.5 py-3">
						<ProgressBar done={state.done} total={state.total} className="w-full" />
						<p className="truncate text-muted-foreground text-xs">
							{state.current.split("/").at(-1) || "Comparing what is here already"}
						</p>
					</div>
				)}
				{state.kind === "waitingForRestart" && (
					<SongsRow counts={state.counts} placing="atRestart" />
				)}
			</FrameSection>
			{state.kind === "waitingForRestart" && state.counts.failed > 0 && (
				<FailureList messages={state.counts.errors} total={state.counts.failed} />
			)}
		</div>
	);
}

// ---- starting one ------------------------------------------------------------------------------

const ownerText = (owner: BackupOwner): string => {
	switch (owner.kind) {
		case "thisDevice":
			return "This device's Backup";
		case "anotherDevice":
			return `The Backup of ${owner.deviceName}`;
		case "unknown":
			return "A Backup";
	}
};

/** What restoring does to the library that is here. */
function RestoreFacts() {
	const home = useLibraryHome().data;
	return (
		<Facts>
			<Fact tone="changed">Playlists, tags and cues go back to that day</Fact>
			{home && home.kind !== "none" && (
				<Fact
					tone="changed"
					hint="You rejoin after the restart, when you say so. Nothing is sent to it before."
				>
					{`Out of ${home.name ?? "the shared library"} until you rejoin`}
				</Fact>
			)}
			<Fact
				tone="kept"
				hint={`A song that differs from the copy goes to the ${TRASH}. Songs the copy does not know stay in your library.`}
			>
				No song is lost
			</Fact>
			<Fact tone="kept">Today's library is saved first</Fact>
		</Facts>
	);
}

function RestoreForm({
	target,
	owner,
	copies,
	onCancel,
}: {
	target: SyncTarget;
	owner: BackupOwner;
	copies: readonly [DatabaseCopy, ...DatabaseCopy[]];
	onCancel?: (() => void) | undefined;
}) {
	const libraryRoot = useLibraryRoot().data ?? null;
	const hasLibrary = (useTracks().data?.length ?? 0) > 0;
	const [chosen, setChosen] = useState<CopyName>(copies[0].name);
	const [picked, setPicked] = useState<string | null>(null);
	const start = useStartLibraryRestore();
	const copyId = useId();
	const root = picked ?? libraryRoot;
	const copy = copies.find((candidate) => candidate.name === chosen) ?? copies[0];
	const begin = () => {
		if (root !== null) {
			start.mutate({ targetId: target.id, copy: copy.name, root });
		}
	};
	const chooseFolder = async () => {
		const folder = await pickRestoreFolder();
		if (folder !== null) {
			setPicked(folder);
		}
	};
	const ready = root !== null && !start.isPending;
	return (
		<FrameSection title="Restore your library" description={ownerText(owner)} wellClassName="px-4">
			<SettingRow
				label={
					<label htmlFor={copyId}>
						<SettingLabel
							icon={<Database />}
							title="Copy"
							hint="Your playlists, tags, cues and settings as they were then"
						/>
					</label>
				}
			>
				<Select
					id={copyId}
					value={copy.name}
					className="w-60"
					options={copies.map((candidate, index) => ({
						value: candidate.name,
						label: `${copyLabel(candidate.at)}${index === 0 ? " (newest)" : ""}`,
					}))}
					onChange={(name) => {
						const next = copies.find((candidate) => candidate.name === name);
						setChosen(next?.name ?? copies[0].name);
					}}
				/>
			</SettingRow>
			<SettingRow
				label={
					<SettingLabel
						icon={<FolderOpen />}
						title="Songs go to"
						hint={root ?? "Choose a folder for your music"}
					/>
				}
			>
				<Button size="sm" variant="outline" onClick={() => void chooseFolder()}>
					{root === null ? "Choose folder…" : "Change…"}
				</Button>
			</SettingRow>
			{hasLibrary && (
				<div className="py-3">
					<RestoreFacts />
				</div>
			)}
			<FormFooter
				warn={start.isError}
				status={start.isError ? String(start.error) : root === null && "Choose a folder first"}
			>
				{onCancel && (
					<Button variant="ghost" onClick={onCancel}>
						Cancel
					</Button>
				)}
				{hasLibrary ? (
					<ConfirmButton
						disabled={!ready}
						confirmLabel="Restore this copy"
						consequence={<RestoreFacts />}
						onConfirm={begin}
					>
						<ArchiveRestore /> Restore…
					</ConfirmButton>
				) : (
					<Button disabled={!ready} onClick={begin}>
						<ArchiveRestore /> Restore
					</Button>
				)}
			</FormFooter>
		</FrameSection>
	);
}

/** Restoring a whole library from a folder or bucket: the form, then how far it is. */
export function RestoreLibrary({
	target,
	onCancel,
}: {
	target: SyncTarget;
	/** Goes back without restoring; without one there is nowhere to go back to. */
	onCancel?: (() => void) | undefined;
}) {
	const restore = useRestore();
	if (restore.data && restore.data.restore !== null) {
		return <RestoreProgress view={restore.data} />;
	}
	return <RestoreChoice target={target} onCancel={onCancel} />;
}

function RestoreChoice({
	target,
	onCancel,
}: {
	target: SyncTarget;
	onCancel?: (() => void) | undefined;
}) {
	const contents = useRestoreContents(target.id);
	return (
		<Loaded queries={[contents]} what="what this Backup holds">
			{({ owner, copies: [newest, ...older] }) =>
				newest ? (
					<RestoreForm
						target={target}
						owner={owner}
						copies={[newest, ...older]}
						onCancel={onCancel}
					/>
				) : (
					<EmptyState
						icon={<ArchiveRestore />}
						title="No Backup here"
						action={
							onCancel && (
								<Button variant="outline" onClick={onCancel}>
									Back
								</Button>
							)
						}
					>
						{targetShortName(target)} holds no copy of a library.
					</EmptyState>
				)
			}
		</Loaded>
	);
}

// ---- one song ----------------------------------------------------------------------------------

/** Songs listed at once; the search finds the rest. */
const ASIDE_SHOWN = 100;

const asideKey = (song: Aside) => `${song.folder}/${song.path.join("/")}`;

function AsideRow({ target, song }: { target: SyncTarget; song: Aside }) {
	const queryClient = useQueryClient();
	const [result, setResult] = useState<StartedRestore | null>(null);
	const restore = useActionState(
		() => startRestore({ kind: "song", targetId: target.id, folder: song.folder, path: song.path }),
		{
			onDone: (started) => {
				setResult(started);
				return queryClient.invalidateQueries({ queryKey: ["tracks"] });
			},
		},
	);
	const { file, folder } = asideName(song);
	return (
		<li className="flex items-center gap-3 px-4 py-2.5">
			<span className="min-w-0 flex-1">
				<span className="block truncate text-sm">{file}</span>
				<span className="block truncate text-muted-foreground text-xs">
					{folder && `${folder} · `}
					{formatBytes(song.size)}
				</span>
				{restore.error !== null && (
					<span className="block text-destructive text-xs">{String(restore.error)}</span>
				)}
			</span>
			<span className="shrink-0 text-muted-foreground text-xs">
				{copyLabel(song.at).split(",")[0]}
			</span>
			{result === null ? (
				<Button
					size="sm"
					variant="outline"
					aria-label={`Restore ${file}`}
					disabled={restore.pending}
					onClick={() => void restore.start(undefined)}
				>
					<Undo2 /> Restore
				</Button>
			) : (
				<span className="inline-flex items-center gap-1 text-success text-xs [&_svg]:size-3.5">
					<Check />
					{result.kind === "songAlreadyThere"
						? "Already in your library"
						: result.kind === "songBack" && result.replaced
							? `Back, the other one is in the ${TRASH}`
							: "Back in your library"}
				</span>
			)}
		</li>
	);
}

/** The songs a Backup replaced or removed in the last 30 days, each with a way back. */
function AsideSongs({ target }: { target: SyncTarget }) {
	const contents = useRestoreContents(target.id);
	const [query, setQuery] = useState("");
	return (
		<Loaded queries={[contents]} what="what this Backup set aside">
			{({ aside }) => {
				if (aside.length === 0) {
					return (
						<EmptyState icon={<Undo2 />} title="Nothing set aside">
							A song you replace or delete is kept on the Backup for 30 days, and listed here.
						</EmptyState>
					);
				}
				const found = findAside(aside, query);
				return (
					<div className="space-y-3">
						<SearchField
							value={query}
							onChange={setQuery}
							placeholder="Find a replaced or removed song"
							count={found.length}
							pageSearch
						/>
						<FrameSection
							title="Replaced and removed songs"
							count={aside.length}
							description="Kept for 30 days. A song goes back to where it was."
						>
							<ul className="divide-y divide-hairline">
								{found.slice(0, ASIDE_SHOWN).map((song) => (
									<AsideRow key={asideKey(song)} target={target} song={song} />
								))}
							</ul>
							{found.length > ASIDE_SHOWN && (
								<p className="px-4 py-2.5 text-muted-foreground text-xs">
									{(found.length - ASIDE_SHOWN).toLocaleString()} more. Search to find them.
								</p>
							)}
						</FrameSection>
					</div>
				);
			}}
		</Loaded>
	);
}

/**
 * The two ways back from a Backup, the only things that change the library from it: the whole
 * library as it was on a day, or one song it replaced or removed.
 */
export function RestoreFromBackup({ target }: { target: SyncTarget }) {
	const restoring = (useRestore().data?.restore ?? null) !== null;
	return (
		<>
			<RestoreLibrary target={target} />
			{!restoring && <AsideSongs target={target} />}
		</>
	);
}

// ---- after the restart -------------------------------------------------------------------------

/**
 * Backs up here in place of the device the library came from. Asked for, as that device may still
 * be in use.
 */
export function TakeOverButton({
	targetId,
	deviceName,
}: {
	targetId: number;
	deviceName: string | null;
}) {
	const takeOver = useTakeOverBackup();
	const old = deviceName ?? "the other device";
	return (
		<>
			<ConfirmButton
				size="sm"
				variant="outline"
				disabled={takeOver.isPending}
				confirmLabel="Back up this device here"
				consequence={
					<Facts>
						<Fact tone="lost">{`Backing up ${old} here`}</Fact>
						<Fact tone="kept">Everything already on it</Fact>
					</Facts>
				}
				onConfirm={() => takeOver.mutate(targetId)}
			>
				Back up this device here…
			</ConfirmButton>
			{takeOver.isError && <ErrorLine>{String(takeOver.error)}</ErrorLine>}
		</>
	);
}

function TakeOverRow({ targetId }: { targetId: number }) {
	const backup = useBackup(targetId).data;
	if (!backup?.canTakeOver) {
		return null;
	}
	const { status } = backup;
	const old = status.kind === "claimedByAnotherDevice" ? status.deviceName : null;
	return (
		<SettingRow
			label={
				<SettingLabel
					icon={<ArchiveRestore />}
					title="This device is not backed up yet"
					hint={`The Backup still belongs to ${old ?? "the device it came from"}`}
				/>
			}
		>
			<TakeOverButton targetId={targetId} deviceName={old} />
		</SettingRow>
	);
}

/** Says once that the library was restored, and what is left to do. */
export function RestoredNotice({ onOpenTarget }: { onOpenTarget: (targetId: number) => void }) {
	const view = useRestore().data;
	const dismiss = useDismissRestored();
	if (!view || view.restored === null) {
		return null;
	}
	const { restored, rejoin } = view;
	return (
		<FrameSection
			title="Your library is restored"
			description={`Database copy · ${copyLabel(restored.copyAt)}`}
			wellClassName="px-4"
			action={
				<Button
					size="sm"
					variant="outline"
					disabled={dismiss.isPending}
					onClick={() => dismiss.mutate()}
				>
					Done
				</Button>
			}
		>
			<SongsRow counts={restored.counts} placing="done" />
			<TakeOverRow targetId={restored.targetId} />
			{rejoin && (
				<SettingRow
					label={
						<SettingLabel
							icon={<Users />}
							title={`${rejoin.name ?? "Your shared library"} is not joined yet`}
							hint="Rejoin to get what other members changed since, and to share your edits again"
						/>
					}
				>
					{rejoin.targetId !== null && (
						<Button
							size="sm"
							variant="outline"
							onClick={() => rejoin.targetId !== null && onOpenTarget(rejoin.targetId)}
						>
							Rejoin…
						</Button>
					)}
				</SettingRow>
			)}
		</FrameSection>
	);
}

/**
 * On a first launch, the way back for someone who had manplay before; nothing once there are
 * songs, or where there is no library folder to restore into.
 */
export function RestoreOffer({ onRestore }: { onRestore: () => void }) {
	const songs = useTracks().data;
	const restore = useRestore().data;
	const { songs: kept } = useDevice();
	if (kept !== "folder" || songs?.length !== 0 || !restore || restore.restore !== null) {
		return null;
	}
	return (
		<SettingRows>
			<SettingRow
				label={
					<SettingLabel
						icon={<ArchiveRestore />}
						title="Used manplay before?"
						hint="Bring your songs, playlists and tags back from a Backup."
					/>
				}
			>
				<Button size="sm" variant="outline" onClick={onRestore}>
					Restore from a Backup
				</Button>
			</SettingRow>
		</SettingRows>
	);
}

/** The whole restore that goes on, or how the last one went; nothing for a library never restored. */
export function RestoreOnLibrary({ onOpenTarget }: { onOpenTarget: (targetId: number) => void }) {
	const view = useRestore().data;
	return view && view.restore !== null ? (
		<RestoreProgress view={view} />
	) : (
		<RestoredNotice onOpenTarget={onOpenTarget} />
	);
}

/** Status bar notice: a restore that waits for the user. One that downloads is a job's pill. */
export function RestoreIndicator({ onClick }: { onClick: (targetId: number) => void }) {
	const view = useRestore().data;
	if (!view || view.restore === null) {
		return null;
	}
	const { state, restore } = view;
	if (state.kind !== "waitingForRestart" && state.kind !== "failed") {
		return null;
	}
	return (
		<button
			type="button"
			onClick={() => onClick(restore.targetId)}
			className={cn(
				"flex items-center gap-1.5 rounded-md px-1.5 py-0.5",
				state.kind === "failed"
					? "text-warning hover:bg-warning/15"
					: "text-primary hover:bg-primary/15",
			)}
		>
			<ArchiveRestore className="size-3.5" />
			{state.kind === "failed" ? "Restoring stopped" : "Restart to finish restoring"}
		</button>
	);
}
