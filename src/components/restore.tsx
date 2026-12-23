import { useQueryClient } from "@tanstack/react-query";
import { relaunch } from "@tauri-apps/plugin-process";
import { ArchiveRestore, RotateCcw, Undo2 } from "lucide-react";
import { useId, useState } from "react";
import { Change } from "#/components/change.tsx";
import { FailureList } from "#/components/failure-list.tsx";
import { FormFooter } from "#/components/form-frame.tsx";
import { Loaded } from "#/components/loaded.tsx";
import { EmptyState, ErrorLine } from "#/components/page.tsx";
import { Progress } from "#/components/progress.tsx";
import { FieldRow, Group } from "#/components/screen.tsx";
import { Standing } from "#/components/standing.tsx";
import { StatusNotice } from "#/components/status-notice.tsx";
import { Timeline } from "#/components/timeline.tsx";
import { Button } from "#/components/ui/button.tsx";
import { ConfirmButton } from "#/components/ui/confirm-button.tsx";
import { Fact, Facts } from "#/components/ui/facts.tsx";
import { Fold, useFold } from "#/components/ui/fold.tsx";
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
} from "#/lib/api.ts";
import { folderDetail, readFailure } from "#/lib/failures.ts";
import { dayLabel } from "#/lib/format.ts";
import { baseName } from "#/lib/fs-path.ts";
import { PAGE_SIDES } from "#/lib/page-layout.ts";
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
	copyLabel,
	countsParts,
	findAside,
	type RestorePlacing,
	restoreStanding,
} from "#/lib/restore-status.ts";
import { useScreenState } from "#/lib/screen-memory.ts";
import { cn } from "#/lib/utils.ts";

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
		<FieldRow
			label="Songs"
			description={countsParts(counts, placing).join(", ") || "None in this copy"}
			align="center"
		>
			<span className="text-sm tabular-nums">{here.toLocaleString()}</span>
		</FieldRow>
	);
}

/** The whole restore that goes on now: how far it is, and what it leaves to the user. */
export function RestoreProgress({ view }: { view: RestoreView }) {
	const standing = restoreStanding(view.state);
	if (standing === null) {
		return null;
	}
	const { state } = view;
	return (
		<>
			<Group title="Restoring your library" titleHidden>
				<Standing of={standing}>
					<RestoreButtons state={state} />
				</Standing>
				{state.kind === "downloading" && (
					<Progress
						of={{ done: state.done, total: state.total, current: baseName(state.current) }}
						className={cn(PAGE_SIDES, "py-3")}
					>
						<Progress.Bar />
						<Progress.Current>Comparing…</Progress.Current>
					</Progress>
				)}
				{state.kind === "waitingForRestart" && (
					<SongsRow counts={state.counts} placing="atRestart" />
				)}
			</Group>
			{state.kind === "waitingForRestart" && state.counts.failed > 0 && (
				<div className={cn(PAGE_SIDES, "border-hairline border-b py-4 [--diff-inset:1.25rem]")}>
					<FailureList
						failures={state.counts.errors.map(readFailure)}
						total={state.counts.failed}
					/>
				</div>
			)}
		</>
	);
}

// ---- starting one ------------------------------------------------------------------------------

/** Whose library it is, where it is not this device's own. */
const ownerText = (owner: BackupOwner): string | undefined =>
	owner.kind === "anotherDevice" ? `The Backup of ${owner.deviceName}` : undefined;

/** What restoring does to the library that is here. */
function RestoreFacts() {
	const home = useLibraryHome().data;
	return (
		<Facts>
			<Fact tone="changed">Playlists, tags and cues go back to that day</Fact>
			{home && home.kind !== "none" && (
				<Fact tone="changed">{`Out of ${home.name ?? "the Remote Library"} until you rejoin`}</Fact>
			)}
			<Fact tone="kept" hint={`Changed songs go to the ${TRASH}`}>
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
		<Group title="Restore your library" description={ownerText(owner)}>
			<FieldRow label="Copy from" htmlFor={copyId} align="center">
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
			</FieldRow>
			<FieldRow label="Songs go to" description={root} align="center">
				<Button size="sm" variant="outline" onClick={() => void chooseFolder()}>
					{root === null ? "Choose folder…" : "Change…"}
				</Button>
			</FieldRow>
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
		</Group>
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
					/>
				)
			}
		</Loaded>
	);
}

// ---- one song ----------------------------------------------------------------------------------

/** Songs listed at once, and the more each press shows. */
const ASIDE_FOLD = { first: 100, page: 100 };

const asideKey = (song: Aside) => `${song.folder}/${song.path.join("/")}`;

/** What became of a song asked back. */
const RESTORED = {
	there: "Already in your library",
	replaced: `Back, the other one is in the ${TRASH}`,
	back: "Back in your library",
} as const;

function wayBack(result: StartedRestore): keyof typeof RESTORED {
	if (result.kind === "songAlreadyThere") {
		return "there";
	}
	return result.kind === "songBack" && result.replaced ? "replaced" : "back";
}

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
	const file = song.path.at(-1) ?? "";
	return (
		<Timeline.Row
			className={PAGE_SIDES}
			row={{
				key: asideKey(song),
				op: "keep",
				subject: { kind: "file", path: song.path },
				details: folderDetail(song.path),
				size: song.size,
			}}
			aside={
				<>
					<span className="mr-1.5 w-20 text-right">{dayLabel(song.at)}</span>
					{result === null && (
						<Button
							size="xs"
							variant="outline"
							aria-label={`Restore ${file}`}
							disabled={restore.pending}
							onClick={() => void restore.start(undefined)}
						>
							Restore
						</Button>
					)}
				</>
			}
		>
			{result !== null && (
				<Change.Line className="text-success">{RESTORED[wayBack(result)]}</Change.Line>
			)}
			{restore.error !== null && (
				<Change.Line className="text-destructive">{String(restore.error)}</Change.Line>
			)}
		</Timeline.Row>
	);
}

function AsideList({ target, songs }: { target: SyncTarget; songs: readonly Aside[] }) {
	const fold = useFold(songs, ASIDE_FOLD);
	return (
		<>
			<Timeline.List className="py-1.5">
				{fold.items.map((song) => (
					<AsideRow key={asideKey(song)} target={target} song={song} />
				))}
			</Timeline.List>
			{fold.hidden > 0 && (
				<div className={cn(PAGE_SIDES, "pb-1.5")}>
					<Fold.More fold={fold} />
				</div>
			)}
		</>
	);
}

/** The songs a Backup replaced or removed in the last 30 days, each with a way back. */
function AsideSongs({ target }: { target: SyncTarget }) {
	const contents = useRestoreContents(target.id);
	const [query, setQuery] = useScreenState("aside-search", "");
	return (
		<Loaded queries={[contents]} what="what this Backup set aside">
			{({ aside }) => {
				if (aside.length === 0) {
					return <EmptyState icon={<Undo2 />} title="No replaced or removed songs" />;
				}
				const found = findAside(aside, query);
				return (
					<Group
						title="Replaced and removed songs"
						count={aside.length}
						description="Kept for 30 days"
						action={
							<SearchField
								value={query}
								onChange={setQuery}
								placeholder="Find a replaced or removed song"
								count={found.length}
								pageSearch
							/>
						}
					>
						<AsideList target={target} songs={found} />
					</Group>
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
		<FieldRow
			label="This device is not backed up yet"
			description={`The Backup belongs to ${old ?? "the device it came from"}`}
			align="center"
		>
			<TakeOverButton targetId={targetId} deviceName={old} />
		</FieldRow>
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
		<Group
			title="Your library is restored"
			description={copyLabel(restored.copyAt)}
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
				<FieldRow
					label={`${rejoin.name ?? "Your Remote Library"} is not joined yet`}
					align="center"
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
				</FieldRow>
			)}
		</Group>
	);
}

/**
 * On a first launch, the way back for someone who had dubpl8 before; nothing once there are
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
		<Group>
			<FieldRow label="Used dubpl8 before?" align="center">
				<Button size="sm" variant="outline" onClick={onRestore}>
					Restore from a Backup
				</Button>
			</FieldRow>
		</Group>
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
	const failed = state.kind === "failed";
	return (
		<StatusNotice
			tone={failed ? "warning" : "primary"}
			icon={<ArchiveRestore />}
			onClick={() => onClick(restore.targetId)}
		>
			{failed ? "Restoring stopped" : "Restart to finish restoring"}
		</StatusNotice>
	);
}
