import { type UseQueryResult, useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { Dialog } from "#/components/confirm-dialog.tsx";
import { ErrorLine, LoadingLine } from "#/components/page.tsx";
import { StreamedLeaveChoice } from "#/components/streamed-leave-choice.tsx";
import { Button } from "#/components/ui/button.tsx";
import { Fact, Facts } from "#/components/ui/facts.tsx";
import {
	type FoundLibrary,
	type JoinChoice,
	type LeaveChoice,
	libsyncInspect,
	libsyncInspectFolder,
	type StreamedOnLeaving,
} from "#/lib/api.ts";
import { formatBytes, timeAgo } from "#/lib/format.ts";
import { homeLabel, isHome, placeName } from "#/lib/library-place.ts";
import { LIST_GROUP } from "#/lib/list-motion.ts";
import { uploadsOf } from "#/lib/needs-you.ts";
import type { ShareIntent } from "#/lib/place-routes.ts";
import {
	LIBRARY_INSPECT_KEY,
	type LibraryPlace,
	useDevice,
	useJoinLibrary,
	useLeaveLibrary,
	useLibraryHome,
	useLibraryRoot,
	useLibrarySyncStatus,
	useLibrarySyncWatch,
	useStreamedSongs,
	useSyncRescan,
	useSyncTargets,
	useTargetScan,
} from "#/lib/queries.ts";
import { type TourTarget, tourTarget } from "#/lib/tutorial-script.ts";
import { useSwapMotion } from "#/lib/use-swap-motion.ts";
import { cn } from "#/lib/utils.ts";

/** What a shared library carries between computers. */
const SHARED_KINDS = [
	"Tags",
	"Playlists",
	"Smart playlists",
	"BPM",
	"Key",
	"Beat grids",
	"Waveforms",
	"Cues",
] as const;

/** Reads what a place holds; writes nothing. */
export function useInspect(
	place: LibraryPlace,
	options: { enabled?: boolean; staleTime?: number },
) {
	return useQuery({
		queryKey: [...LIBRARY_INSPECT_KEY, place.kind === "target" ? place.target.id : "folder"],
		queryFn: () =>
			place.kind === "target" ? libsyncInspect(place.target.id) : libsyncInspectFolder(),
		retry: false,
		...options,
	});
}

/** One answer in a dialog that has several: what it is, and what it does. */
function Choice({
	label,
	hint,
	onClick,
	disabled,
	tone = "plain",
	tour,
}: {
	label: string;
	/** What its name does not tell of what it does. */
	hint?: string | undefined;
	onClick: () => void;
	disabled?: boolean;
	tone?: "main" | "plain" | "danger";
	tour?: TourTarget;
}) {
	return (
		<button
			type="button"
			onClick={onClick}
			disabled={disabled}
			{...(tour === undefined ? {} : tourTarget(tour))}
			className={cn(
				"w-full rounded-lg border px-3 py-2 text-left outline-none transition-colors hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring/60 disabled:opacity-50",
				tone === "main" && "border-primary/50 bg-primary/5",
				tone === "danger" && "border-destructive/40",
			)}
		>
			<span className="block font-medium text-foreground text-sm">{label}</span>
			{hint && <span className="block text-muted-foreground text-xs">{hint}</span>}
		</button>
	);
}

/** Leaving the library: keep what was shared as local items, or only what was always local. */
export function LeaveLibraryDialog({
	label,
	title,
	onDone,
	onCancel,
}: {
	/** What this device calls the library. */
	label: string;
	title?: string;
	onDone: () => void;
	onCancel: () => void;
}) {
	const leave = useLeaveLibrary();
	const [last, setLast] = useState<LeaveChoice>("keepCopy");
	const [streamed, setStreamed] = useState<StreamedOnLeaving>("download");
	const streaming = useStreamedSongs().data;
	const streamedCount = streaming?.playable ? streaming.count : 0;
	// What becomes of the streamed songs is asked first, on its own.
	const [streamedAnswered, setStreamedAnswered] = useState(false);
	const askingStreamed = streamedCount > 0 && !streamedAnswered;
	const swap = useSwapMotion(askingStreamed ? "streamed" : "choice");
	const go = (choice: LeaveChoice, sync: boolean) => {
		setLast(choice);
		leave.mutate(
			{ choice, sync, streamed: streamedCount > 0 ? streamed : undefined },
			{ onSuccess: onDone },
		);
	};
	const heading = title ?? `Leave ${label}?`;
	if (askingStreamed) {
		return (
			<Dialog
				title={heading}
				onCancel={onCancel}
				footer={
					<div className="flex justify-end gap-2">
						<Button variant="ghost" onClick={onCancel}>
							Cancel
						</Button>
						<Button onClick={() => setStreamedAnswered(true)}>Continue</Button>
					</div>
				}
			>
				<StreamedLeaveChoice count={streamedCount} value={streamed} onChange={setStreamed} />
			</Dialog>
		);
	}
	return (
		<Dialog
			title={heading}
			onCancel={onCancel}
			footer={
				<div className={cn("space-y-2", swap)}>
					<Choice
						tone="main"
						label="Keep a copy"
						hint="Shared tags and playlists stay here."
						disabled={leave.isPending}
						onClick={() => go("keepCopy", true)}
					/>
					<Choice
						label="Keep only what is mine"
						hint="Removes shared tags and playlists here."
						disabled={leave.isPending}
						onClick={() => go("keepLocal", true)}
					/>
					{leave.isError && (
						<div className="space-y-2">
							<ErrorLine>{String(leave.error)}</ErrorLine>
							<Button variant="outline" disabled={leave.isPending} onClick={() => go(last, false)}>
								Leave without syncing
							</Button>
						</div>
					)}
					<div className="flex items-center justify-end gap-2">
						{leave.isPending && (
							<LoadingLine>
								{streamedCount > 0 && streamed === "download" ? "Downloading songs…" : "Leaving…"}
							</LoadingLine>
						)}
						<Button variant="ghost" onClick={onCancel}>
							Cancel
						</Button>
					</div>
				</div>
			}
		>
			The other members keep it.
		</Dialog>
	);
}

function Members({ found }: { found: FoundLibrary }) {
	return (
		<div className="space-y-2">
			<ul {...LIST_GROUP} className="space-y-0.5">
				{found.members.map((m) => (
					<li key={`${m.name}-${m.lastSeen}`} className="flex justify-between gap-3 text-xs">
						<span className="truncate">
							{m.name}
							{m.mine && " (this device)"}
						</span>
						<span className="shrink-0 tabular-nums">{timeAgo(m.lastSeen)}</span>
					</li>
				))}
			</ul>
		</div>
	);
}

type Stage = "leave" | "look";

/**
 * Reads what a destination (or the library folder) holds and asks what to do about it: join
 * (two ways), start a library, or leave it be. A device is in one library at a time, so a device
 * that is in another one is asked to leave it first.
 */
export function JoinLibraryDialog({
	place,
	intent = "start",
	onJoined,
	onClose,
}: {
	place: LibraryPlace;
	/** What the user came for, when a place turns out to hold no library. */
	intent?: ShareIntent;
	/** In place of `onClose` once this device is in the library. */
	onJoined?: (() => void) | undefined;
	onClose: () => void;
}) {
	const targets = useSyncTargets().data ?? [];
	const home = useLibraryHome().data;
	const other = home && !isHome(home, place) ? homeLabel(home, targets) : null;
	const [stage, setStage] = useState<Stage>(other ? "leave" : "look");
	const join = useJoinLibrary();
	const [note, setNote] = useState<string | null>(null);
	const found = useInspect(place, { enabled: stage !== "leave" });
	const done = onJoined ?? onClose;
	const go = (choice: JoinChoice) =>
		join.mutate(
			{ place, choice },
			{
				onSuccess: (error) => {
					if (error) {
						setNote(error);
					} else {
						done();
					}
				},
			},
		);
	const where = placeName(place);

	if (stage === "leave" && other) {
		return (
			<LeaveLibraryDialog
				label={other}
				title={`Leave ${other} to join the one in ${where}?`}
				onDone={() => setStage("look")}
				onCancel={onClose}
			/>
		);
	}
	if (note !== null) {
		return (
			<Dialog
				title="Joined, but the first sync did not finish"
				onCancel={done}
				footer={
					<div className="flex justify-end">
						<Button onClick={done}>Close</Button>
					</div>
				}
			>
				{note} Tries again at the next sync.
			</Dialog>
		);
	}
	return (
		<LookDialog
			place={place}
			intent={intent}
			found={found}
			join={join}
			onChoose={go}
			onClose={onClose}
		/>
	);
}

type Inspect = UseQueryResult<FoundLibrary | null>;
type Join = ReturnType<typeof useJoinLibrary>;

/** How the dialogs word each kind of place. */
const WORDING = {
	target: {
		startTitle: (where: string) => `Start a library on ${where}?`,
		startLabel: "Start a library",
		startSummary: null,
		starting: "Starting the library…",
		notNow: "Not now",
		foundTitle: (name: string) => `Library found: ${name}`,
		dontJoin: "Don't join",
	},
	folder: {
		startTitle: () => "Start a library in your music folder?",
		startLabel: "Start a library",
		startSummary: "Computers that open this folder can join.",
		starting: "Starting the library…",
		notNow: "Not now",
		foundTitle: (name: string) => `Library found: ${name}`,
		dontJoin: "Don't join",
	},
} as const;

/** What the place holds, and the ways to join it, start one there, or not share. */
function LookDialog({
	place,
	intent,
	found,
	join,
	onChoose,
	onClose,
}: {
	place: LibraryPlace;
	intent: ShareIntent;
	found: Inspect;
	join: Join;
	onChoose: (choice: JoinChoice) => void;
	onClose: () => void;
}) {
	const where = placeName(place);
	const words = WORDING[place.kind];
	if (found.isPending || found.isFetching) {
		return (
			<Dialog title={`Looking in ${where}`} onCancel={onClose} footer={null}>
				<LoadingLine>Looking…</LoadingLine>
			</Dialog>
		);
	}
	if (found.isError) {
		return (
			<Dialog
				title={`Could not look in ${where}`}
				onCancel={onClose}
				footer={
					<div className="flex justify-end gap-2">
						<Button variant="ghost" onClick={onClose} disabled={join.isPending}>
							{words.notNow}
						</Button>
						<Button onClick={() => found.refetch()}>Try again</Button>
					</div>
				}
			>
				{String(found.error)}
			</Dialog>
		);
	}
	if (found.data === null) {
		return (
			<StartDialog
				place={place}
				intent={intent}
				join={join}
				onChoose={onChoose}
				onClose={onClose}
			/>
		);
	}
	return (
		<FoundDialog
			place={place}
			library={found.data}
			join={join}
			onChoose={onChoose}
			onClose={onClose}
		/>
	);
}

/**
 * What joining a library uploads: the songs here that are not there yet, from a read of the folder. Nothing for a shared folder, where the songs already are, or on a
 * device that only streams.
 */
function SongsToUpload({ place }: { place: LibraryPlace }) {
	const { songs } = useDevice();
	if (place.kind !== "target" || songs !== "folder") {
		return null;
	}
	return (
		// Room for the answer while it is counted: the card has found its place by then, and growing
		// would push it over the button it came from.
		<div className="mt-3 min-h-10 text-sm">
			<UploadCount targetId={place.target.id} where={placeName(place)} />
		</div>
	);
}

function UploadCount({ targetId, where }: { targetId: number; where: string }) {
	const scan = useTargetScan(targetId);
	const paused = useLibrarySyncStatus().data?.auto === false;
	const { mutate: readNow } = useSyncRescan();
	// Only the Remote Library is read in the background, and this folder is not that yet.
	const neverRead = scan.data === null;
	useEffect(() => {
		if (neverRead) {
			readNow([targetId]);
		}
	}, [neverRead, readNow, targetId]);
	if (scan.isPending || scan.data === null) {
		return <LoadingLine>Counting songs…</LoadingLine>;
	}
	if (scan.isError || scan.data.plan.error !== null) {
		return (
			<p className="text-muted-foreground">Could not read {where} to count the songs to upload.</p>
		);
	}
	const { songs, bytes } = uploadsOf(scan.data.plan);
	if (songs === 0) {
		return <p>No songs to upload.</p>;
	}
	return (
		<p>
			<span className="font-medium">
				{songs.toLocaleString()} {songs === 1 ? "song" : "songs"} ({formatBytes(bytes)})
			</span>{" "}
			will upload to {where}
			{paused && ", and syncing resumes"}.
		</p>
	);
}

/** No library at the place yet: start one there, or leave it be. */
function StartDialog({
	place,
	intent,
	join,
	onChoose,
	onClose,
}: {
	place: LibraryPlace;
	intent: ShareIntent;
	join: Join;
	onChoose: (choice: JoinChoice) => void;
	onClose: () => void;
}) {
	const words = WORDING[place.kind];
	return (
		<Dialog
			title={
				intent === "join"
					? `No library in ${placeName(place)}. Start one?`
					: words.startTitle(placeName(place))
			}
			onCancel={onClose}
			footer={
				<div className="space-y-2">
					<Choice
						tone="main"
						label={words.startLabel}
						tour="library-start"
						disabled={join.isPending}
						onClick={() => onChoose("start")}
					/>
					<Choice label={words.notNow} disabled={join.isPending} onClick={onClose} />
					{join.isError && <ErrorLine>{String(join.error)}</ErrorLine>}
					{join.isPending && <LoadingLine>{words.starting}</LoadingLine>}
				</div>
			}
		>
			{words.startSummary !== null && <p>{words.startSummary}</p>}
			<SongsToUpload place={place} />
			<Facts className="mt-3">
				{SHARED_KINDS.map((kind) => (
					<Fact key={kind} tone="sent">
						{kind}
					</Fact>
				))}
				<Fact tone="kept">This device's settings</Fact>
			</Facts>
		</Dialog>
	);
}

/** A library is at the place: who is in it, and the two ways to join. */
function FoundDialog({
	place,
	library,
	join,
	onChoose,
	onClose,
}: {
	place: LibraryPlace;
	library: FoundLibrary;
	join: Join;
	onChoose: (choice: JoinChoice) => void;
	onClose: () => void;
}) {
	const words = WORDING[place.kind];
	return (
		<Dialog
			title={words.foundTitle(library.name)}
			onCancel={onClose}
			footer={
				<div className="space-y-2">
					<Choice
						tone="main"
						label="Join and merge"
						hint="Your tags and playlists become shared."
						disabled={join.isPending}
						onClick={() => onChoose("merge")}
					/>
					<Choice
						label="Join, keep mine on this device"
						disabled={join.isPending}
						onClick={() => onChoose("keepLocal")}
					/>
					<Choice label={words.dontJoin} disabled={join.isPending} onClick={onClose} />
					{join.isError && <ErrorLine>{String(join.error)}</ErrorLine>}
					{join.isPending && <LoadingLine>Joining and syncing…</LoadingLine>}
				</div>
			}
		>
			<Members found={library} />
			<SongsToUpload place={place} />
		</Dialog>
	);
}

const DISMISSED_KEY = "manplay.folder-library-dismissed";

function dismissedLibrary(): string | null {
	try {
		return localStorage.getItem(DISMISSED_KEY);
	} catch {
		return null;
	}
}

function dismissLibrary(libraryId: string) {
	try {
		localStorage.setItem(DISMISSED_KEY, libraryId);
	} catch {
		// Without storage the offer comes back next launch, which is harmless.
	}
}

/**
 * Notices a shared library that other computers keep in the library folder (a network share, a
 * synced folder) and offers to join it, once per library. It also follows the syncs the shared
 * library runs on its own, wherever it is kept, so what arrives shows.
 */
export function FolderLibraryWatch() {
	const home = useLibraryHome().data;
	const root = useLibraryRoot().data ?? null;
	useLibrarySyncWatch();
	const outside = home?.kind === "none" && root !== null;
	const found = useQuery({
		queryKey: [...LIBRARY_INSPECT_KEY, "folder", root],
		queryFn: libsyncInspectFolder,
		enabled: outside,
		retry: false,
		refetchOnWindowFocus: false,
	});
	const [closed, setClosed] = useState<string | null>(null);
	const library = found.data;
	const offer =
		outside &&
		library &&
		library.members.some((m) => !m.mine) &&
		library.libraryId !== closed &&
		library.libraryId !== dismissedLibrary();
	if (!offer) {
		return null;
	}
	return (
		<JoinLibraryDialog
			place={{ kind: "folder" }}
			onClose={() => {
				dismissLibrary(library.libraryId);
				setClosed(library.libraryId);
			}}
		/>
	);
}
