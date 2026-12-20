import { useMutation, useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { MenuItemIndicator, MenuRadioGroup, MenuRadioItem, MenuTrigger } from "@ui-sdk/react/menu";
import {
	Check,
	ChevronDown,
	HardDrive,
	HardDriveUpload,
	ListPlus,
	ListX,
	type LucideIcon,
	Trash2,
} from "lucide-react";
import { type ReactNode, useEffect, useLayoutEffect, useMemo, useState } from "react";
import {
	type ChooserTab,
	ExportChooser,
	type HeldPlaylist,
	HeldPlaylists,
} from "#/components/export-chooser.tsx";
import { FormFooter } from "#/components/form-frame.tsx";
import { EmptyState, ErrorLine } from "#/components/page.tsx";
import { SheetHead } from "#/components/phone/bottom-sheet.tsx";
import { Button } from "#/components/ui/button.tsx";
import { ButtonGroup } from "#/components/ui/button-group.tsx";
import { Fact, Facts, type FactTone } from "#/components/ui/facts.tsx";
import { MenuPopup, MenuRoot } from "#/components/ui/popup.tsx";
import { UsbOutputsSettings } from "#/components/usb-outputs.tsx";
import { type PlaylistSource, Review, ReviewCounts } from "#/components/usb-review.tsx";
import { useDetail } from "#/context/detail-context.ts";
import { PanelBarTitle } from "#/context/panel-bar.tsx";
import {
	type ExportSelection,
	exportToUsb,
	listPlaylists,
	listTags,
	onUsbExportProgress,
	playlistTracks,
	type SmartRules,
	smartPlaylistPreview,
	type Track,
	type UsbDiff,
	type UsbDrive,
	type UsbExportProgress,
	type UsbExportReport,
	type UsbLibrary,
	type UsbMode,
	type UsbOutputs,
	usbExportPreview,
	usbExportSelection,
} from "#/lib/api.ts";
import {
	type ChosenTag,
	chosenTags,
	EMPTY_SELECTION,
	plural,
	tagPlaylistName,
} from "#/lib/export-selection.ts";
import { formatBytes } from "#/lib/format.ts";
import { baseName } from "#/lib/fs-path.ts";
import { feel } from "#/lib/haptics.ts";
import { openPhoneMenu } from "#/lib/phone-menu.ts";
import { useDevice, useLibraryHome, useTracks } from "#/lib/queries.ts";
import { trackHasTag } from "#/lib/tag-tree.ts";
import { tourTarget } from "#/lib/tutorial-script.ts";
import { exportSteps, outputProblems, outputResults } from "#/lib/usb-outputs.ts";
import { usePhoneLayout } from "#/lib/use-phone-layout.ts";
import { useSmartPlaylists } from "#/lib/use-smart.ts";
import { USB_EXPORT_KEY, usbNextExportKey, useUsbDrives, useUsbLibrary } from "#/lib/use-usb.ts";
import { cn } from "#/lib/utils.ts";

/** Room the export keeps free for the databases and analysis files (as the backend does). */
const HEADROOM = 16 * 1024 * 1024;

function useExportProgress(running: boolean): UsbExportProgress | null {
	const [progress, setProgress] = useState<UsbExportProgress | null>(null);
	useEffect(() => {
		let cancelled = false;
		let unlisten: (() => void) | undefined;
		void onUsbExportProgress(setProgress).then((fn) => {
			if (cancelled) {
				fn();
			} else {
				unlisten = fn;
			}
		});
		return () => {
			cancelled = true;
			unlisten?.();
		};
	}, []);
	useEffect(() => {
		if (!running) {
			setProgress(null);
		}
	}, [running]);
	return progress;
}

interface Estimate {
	songs: number;
	/** Songs with no file of the same size on the drive. */
	toCopy: number;
	bytes: number;
	/** Still waiting on a chosen playlist's songs. */
	loading: boolean;
}

/**
 * Size of every chosen song by id: the playlists' songs, then songs carrying a chosen tag, then
 * the songs the chosen smart playlists pick.
 */
function chosenSongs(
	fromPlaylists: readonly Track[],
	library: readonly Track[],
	tags: readonly ChosenTag[],
	fromSmart: readonly number[],
): Map<number, number> {
	const songs = new Map(fromPlaylists.map((t) => [t.id, t.size]));
	const smart = new Set(fromSmart);
	for (const t of library) {
		if (smart.has(t.id) || tags.some((tag) => trackHasTag(t, tag.name, tag.reach))) {
			songs.set(t.id, t.size);
		}
	}
	return songs;
}

/**
 * What the chosen playlists and tags add up to. Songs count as already on the drive when it holds
 * a file of exactly the same size, which is how the export itself recognises them.
 */
function useEstimate(
	playlistIds: readonly number[],
	tags: readonly ChosenTag[],
	smart: readonly SmartRules[],
	library: UsbLibrary | undefined,
): Estimate {
	const tracks = useTracks();
	const lists = useQueries({
		queries: playlistIds.map((id) => ({
			queryKey: ["playlist-tracks", id],
			queryFn: () => playlistTracks(id),
		})),
	});
	const previews = useQueries({
		queries: smart.map((rules) => ({
			queryKey: ["smart-preview", rules],
			queryFn: () => smartPlaylistPreview(rules),
		})),
	});
	const needLibrary = tags.length > 0 || smart.length > 0;
	const sizes = useMemo(() => new Set((library?.tracks ?? []).map((t) => t.fileSize)), [library]);
	const songs = chosenSongs(
		lists.flatMap((q) => q.data ?? []),
		needLibrary ? (tracks.data ?? []) : [],
		tags,
		previews.flatMap((q) => q.data?.trackIds ?? []),
	);
	const fresh = [...songs.values()].filter((size) => !sizes.has(size));
	const bytes = fresh.reduce((n, size) => n + size, 0);
	const toCopy = fresh.length;
	return {
		songs: songs.size,
		toCopy,
		bytes,
		loading:
			lists.some((q) => q.isPending) ||
			previews.some((q) => q.isPending) ||
			(needLibrary && tracks.isPending),
	};
}

/**
 * The drive as a bar: what is on it, what this export copies, and what is left. The one bold
 * element of the drawer, since space is what runs out on a stick.
 */
function SpaceMeter({ drive, adding }: { drive: UsbDrive; adding: number }) {
	const total = Math.max(drive.totalBytes, 1);
	const used = drive.totalBytes - drive.freeBytes;
	const fits = adding + HEADROOM <= drive.freeBytes;
	const left = Math.max(drive.freeBytes - adding, 0);
	const pct = (n: number) => `${Math.min(100, (n / total) * 100)}%`;
	return (
		<div className="space-y-2">
			<div
				aria-hidden="true"
				className="flex h-3 overflow-hidden rounded-full bg-muted ring-1 ring-foreground/5"
			>
				<div className="h-full bg-muted-foreground/45" style={{ width: pct(used) }} />
				<div
					className={cn(
						"h-full transition-[width] duration-300 motion-reduce:transition-none",
						fits ? "bg-primary" : "bg-destructive",
					)}
					style={{ width: pct(Math.min(adding, drive.freeBytes)) }}
				/>
			</div>
			<div className="flex flex-wrap gap-x-4 gap-y-1 text-muted-foreground text-xs tabular-nums">
				<Swatch className="bg-muted-foreground/45">{formatBytes(used)} on the drive</Swatch>
				{adding > 0 && (
					<Swatch className={fits ? "bg-primary" : "bg-destructive"}>
						{formatBytes(adding)} to copy
					</Swatch>
				)}
				<span className={cn("ml-auto", !fits && "text-destructive")}>
					{fits ? `${formatBytes(left)} left` : "Doesn't fit"}
				</span>
			</div>
		</div>
	);
}

function Swatch({ className, children }: { className: string; children: ReactNode }) {
	return (
		<span className="flex items-center gap-1.5">
			<span aria-hidden="true" className={cn("size-2 rounded-full", className)} />
			{children}
		</span>
	);
}

/** The bar under the step that is running: how far it is, or just that it is working. */
function StepProgress({ progress }: { progress: UsbExportProgress | null }) {
	const counted = progress !== null && progress.total > 0;
	const pct = counted ? Math.round((progress.done / progress.total) * 100) : 0;
	const doing = progress === null ? "Reading the drive…" : progress.current || "Working…";
	return (
		<>
			<div className="flex justify-between gap-3 text-muted-foreground text-xs">
				<span className="min-w-0 truncate">{doing}</span>
				{counted && (
					<span className="shrink-0 tabular-nums">
						{Math.min(progress.done + 1, progress.total)} of {progress.total}
					</span>
				)}
			</div>
			<div className="h-1 overflow-hidden rounded-full bg-muted">
				<div
					className={cn(
						"h-full w-full origin-left bg-primary transition-[scale] motion-reduce:transition-none",
						!counted && "animate-pulse motion-reduce:animate-none",
					)}
					style={counted ? { scale: `${pct / 100} 1` } : undefined}
				/>
			</div>
		</>
	);
}

/** What an export does, in order, with the current step's progress. */
function Steps({ progress, outputs }: { progress: UsbExportProgress | null; outputs: UsbOutputs }) {
	const all = exportSteps(outputs, useLibraryHome().data?.kind === "target");
	// Before the first report the drive is being read, which is part of the first step.
	const at = progress ? all.findIndex(([p]) => p === progress.phase) : 0;
	return (
		<ol className="space-y-3" aria-live="polite">
			{all.map(([phase, label], i) => {
				const done = i < at;
				const current = i === at;
				return (
					<li key={phase} className="flex gap-3">
						<span
							className={cn(
								"mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full border text-xs",
								done && "border-transparent bg-primary text-primary-foreground",
								current && "border-primary text-primary",
								!done && !current && "text-muted-foreground",
							)}
						>
							{done ? <Check className="size-3" /> : i + 1}
						</span>
						<div className="min-w-0 flex-1 space-y-1.5">
							<p className={cn("text-sm", !done && !current && "text-muted-foreground")}>{label}</p>
							{current && <StepProgress progress={progress} />}
						</div>
					</li>
				);
			})}
		</ol>
	);
}

function Summary({ report, drive }: { report: UsbExportReport; drive: UsbDrive }) {
	return (
		<div className="space-y-4">
			<div className="flex items-start gap-3">
				<span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-success/15 text-success">
					<Check className="size-5" />
				</span>
				<div className="min-w-0">
					<p className="font-medium">
						{plural(report.playlists, "playlist")} on {drive.name}
					</p>
					<p className="text-muted-foreground text-sm">
						{plural(report.libraryTracks, "song")} in the drive's library now
					</p>
				</div>
			</div>
			<dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 border-hairline border-y py-3 text-sm">
				<dt className="text-muted-foreground">Copied</dt>
				<dd className="tabular-nums">
					{plural(report.copied, "song")}, {formatBytes(report.bytesCopied)}
				</dd>
				{report.playlistsRemoved > 0 && (
					<>
						<dt className="text-muted-foreground">Removed</dt>
						<dd className="tabular-nums">
							{plural(report.playlistsRemoved, "playlist or folder", "playlists and folders")}
						</dd>
					</>
				)}
				{report.songsDeleted > 0 && (
					<>
						<dt className="text-muted-foreground">Deleted</dt>
						<dd className="tabular-nums">
							{plural(report.songsDeleted, "song")}, {formatBytes(report.bytesFreed)} freed
						</dd>
					</>
				)}
				<dt className="text-muted-foreground">Already there</dt>
				<dd className="tabular-nums">{plural(report.alreadyThere, "song")}</dd>
				{report.analyzed > 0 && (
					<>
						<dt className="text-muted-foreground">Analyzed</dt>
						<dd className="tabular-nums">{plural(report.analyzed, "song")}</dd>
					</>
				)}
				{report.regridded > 0 && (
					<>
						<dt className="text-muted-foreground">Grids updated</dt>
						<dd className="tabular-nums">{plural(report.regridded, "song")}</dd>
					</>
				)}
				{outputResults(report).map((result) => (
					<div key={result.label} className="contents">
						<dt className="text-muted-foreground">{result.label}</dt>
						<dd className="tabular-nums">{result.text}</dd>
					</div>
				))}
				{report.backup && (
					<>
						<dt className="text-muted-foreground">Previous library</dt>
						<dd className="min-w-0 truncate" data-hint={report.backup}>
							<code className="text-xs">{report.backup}</code>
						</dd>
					</>
				)}
			</dl>
			{outputProblems(report).map((problem) => (
				<ErrorLine key={problem}>{problem}</ErrorLine>
			))}
			{report.failed.length > 0 && (
				<div className="space-y-1">
					<p className="font-medium text-destructive text-sm">
						{plural(report.failed.length, "song")} not exported
					</p>
					<ul className="space-y-1 text-xs">
						{report.failed.map((f) => (
							<li key={f.path} className="truncate" data-hint={`${f.path}: ${f.error}`}>
								{baseName(f.path)}: {f.error}
							</li>
						))}
					</ul>
				</div>
			)}
		</div>
	);
}

/** The drive's playlists with their folders and songs, for the "On drive" tab. */
function heldPlaylists(library: UsbLibrary, removing: ReadonlySet<number>): HeldPlaylist[] {
	const byId = new Map(library.playlists.map((p) => [p.id, p]));
	const songs = new Map(library.tracks.map((t) => [t.id, t]));
	const folders = (parentId: number): string[] => {
		const names: string[] = [];
		for (let p = byId.get(parentId); p && names.length < 32; p = byId.get(p.parentId)) {
			names.unshift(p.name);
		}
		return names;
	};
	return library.playlists
		.filter((p) => !p.isFolder)
		.sort((x, y) => x.sortOrder - y.sortOrder)
		.map((p) => ({
			folders: folders(p.parentId),
			name: p.name,
			removed: removing.has(p.id),
			tracks: p.trackIds.flatMap((id) => {
				const t = songs.get(id);
				return t ? [{ title: t.title, artist: t.artist }] : [];
			}),
		}));
}

/**
 * The choice the drawer opens with: what was last exported to this drive, else the library
 * playlists and tags whose names the drive's playlists already have.
 */
function startingSelection(
	saved: ExportSelection | null | undefined,
	onDrive: ReadonlySet<string>,
	playlists: readonly { id: number; name: string }[],
	tags: readonly { name: string }[],
): ExportSelection {
	if (saved) {
		return saved;
	}
	return {
		playlists: playlists.filter((p) => onDrive.has(p.name)).map((p) => p.id),
		tags: tags.filter((t) => onDrive.has(tagPlaylistName(t.name))).map((t) => t.name),
		tagOnly: [],
		smart: [],
		usbMode: "add",
		usbOutputs: EMPTY_SELECTION.usbOutputs,
		usbFolderFileNames: EMPTY_SELECTION.usbFolderFileNames,
	};
}

/** The changes an export would make, shown for a yes before anything is written. */
function useReview(
	mount: string,
	selection: ExportSelection,
	run: { isPending: boolean; reset: () => void },
	/** On a phone: the review's own screen is on top. */
	reviewing: boolean,
) {
	const detail = useDetail();
	const phone = usePhoneLayout();
	const preview = useMutation({ mutationFn: () => usbExportPreview(mount, selection) });
	const forget = () => {
		preview.reset();
		if (!run.isPending) {
			run.reset();
		}
	};
	// Before the choices are painted again: a swipe back leaves the review without its button.
	// biome-ignore lint/correctness/useExhaustiveDependencies: only as the review's screen goes
	useLayoutEffect(() => {
		if (phone && !reviewing) {
			forget();
		}
	}, [reviewing]);
	return {
		isPending: preview.isPending,
		error: preview.error,
		/** Null until it is asked for and worked out. */
		changes: (phone && !reviewing ? undefined : preview.data) ?? null,
		forget: preview.reset,
		start: () =>
			preview.mutate(undefined, {
				onSuccess: () => {
					if (phone) {
						detail.push({ kind: "usbExport", mount, step: "review" });
					}
				},
			}),
		leave: phone ? detail.back : forget,
	};
}

/** Everything the export drawer shows: what is chosen, what it adds up to, and the run. */
function useUsbExport(
	drive: UsbDrive,
	library: UsbLibrary | undefined,
	open: boolean,
	reviewing: boolean,
) {
	const queryClient = useQueryClient();
	const [tab, setTab] = useState<ChooserTab>("playlists");
	const [draft, setDraft] = useState<ExportSelection | null>(null);
	const playlists = useQuery({ queryKey: ["playlists"], queryFn: listPlaylists, enabled: open });
	const tags = useQuery({ queryKey: ["tags"], queryFn: listTags, enabled: open });
	const saved = useQuery({
		queryKey: ["usb-export-selection", drive.id],
		queryFn: () => usbExportSelection(drive.id),
		enabled: open,
	});
	const onDrive = useMemo(
		() =>
			new Set(
				(library?.playlists ?? [])
					.filter((p) => p.parentId === 0 && !p.isFolder)
					.map((p) => p.name),
			),
		[library],
	);
	const ready = saved.isSuccess && playlists.isSuccess && tags.isSuccess;
	const selection =
		draft ??
		(ready ? startingSelection(saved.data, onDrive, playlists.data, tags.data) : EMPTY_SELECTION);
	const run = useMutation({
		mutationKey: USB_EXPORT_KEY,
		meta: { drive: drive.name },
		mutationFn: () => exportToUsb(drive.mount, selection),
		onSuccess: () => {
			feel("done");
			setDraft(null);
			review.forget();
		},
		onError: () => feel("failed"),
		onSettled: async () => {
			for (const key of [
				["usb-library", drive.mount],
				["usb-formats", drive.mount],
				["usb-drives"],
				["usb-export-selection", drive.id],
				usbNextExportKey(drive.mount),
			]) {
				await queryClient.invalidateQueries({ queryKey: key });
			}
		},
	});
	const review = useReview(drive.mount, selection, run, reviewing);
	const progress = useExportProgress(run.isPending);
	const smart = useSmartPlaylists();
	const chosenSmart = (smart.data ?? []).filter((p) => selection.smart.includes(p.id));
	const estimate = useEstimate(
		open ? selection.playlists : [],
		open ? chosenTags(selection) : [],
		open ? chosenSmart.map((p) => p.rules) : [],
		library,
	);
	const ids = new Set((playlists.data ?? []).map((p) => p.id));
	// Same order as the export writes them, so a later one with the same name wins here too.
	const sources = new Map<string, PlaylistSource>([
		...(playlists.data ?? [])
			.filter((p) => selection.playlists.includes(p.id))
			.map((p): [string, PlaylistSource] => [p.name, "playlist"]),
		...selection.tags.map((t): [string, PlaylistSource] => [tagPlaylistName(t), "tag"]),
		...chosenSmart.map((p): [string, PlaylistSource] => [p.name, "smart"]),
	]);
	const exportNames = new Set([
		...(playlists.data ?? []).filter((p) => selection.playlists.includes(p.id)).map((p) => p.name),
		...selection.tags.map(tagPlaylistName),
		...chosenSmart.map((p) => p.name),
	]);
	const removing =
		selection.usbMode !== "add" ? removedByExport(library, exportNames) : new Set<number>();
	// A drive picked on a phone is never mounted, so there is nothing to eject.
	const picked = useDevice().drives === "picked";
	return {
		drive,
		picked,
		removing,
		sourceOf: (name: string): PlaylistSource => sources.get(name) ?? "playlist",
		/** Playlists (not folders) the export takes off the drive. */
		removingCount: (library?.playlists ?? []).filter((p) => !p.isFolder && removing.has(p.id))
			.length,
		library,
		tab,
		setTab,
		selection,
		setDraft,
		run,
		progress,
		estimate,
		onDrive,
		review,
		count:
			selection.playlists.filter((id) => ids.has(id)).length +
			selection.tags.length +
			chosenSmart.length,
		fits: estimate.bytes + HEADROOM <= drive.freeBytes,
	};
}

/**
 * Ids of the drive's playlists and folders that an export removing the rest takes away: all but
 * the top-level playlists it writes again.
 */
function removedByExport(
	library: UsbLibrary | undefined,
	exportNames: ReadonlySet<string>,
): Set<number> {
	return new Set(
		(library?.playlists ?? [])
			.filter((p) => !(p.parentId === 0 && !p.isFolder && exportNames.has(p.name)))
			.map((p) => p.id),
	);
}

type ExportState = ReturnType<typeof useUsbExport>;

function Body({ x, onLeave }: { x: ExportState; onLeave: () => void }) {
	if (x.run.isSuccess) {
		return <Summary report={x.run.data} drive={x.drive} />;
	}
	if (x.run.isPending) {
		return <Steps progress={x.progress} outputs={x.selection.usbOutputs} />;
	}
	if (x.review.changes) {
		return (
			<Review
				diff={x.review.changes}
				mode={x.selection.usbMode}
				outputs={x.selection.usbOutputs}
				sourceOf={x.sourceOf}
			/>
		);
	}
	return (
		<ExportChooser
			selection={x.selection}
			onChange={x.setDraft}
			tab={x.tab}
			onTab={x.setTab}
			replaces={x.onDrive}
			onLeave={onLeave}
			destination={{
				label: "On drive",
				icon: <HardDrive />,
				content: x.library ? (
					<HeldPlaylists
						playlists={heldPlaylists(x.library, x.removing)}
						empty="No playlists on the drive yet."
					/>
				) : (
					<p className="text-muted-foreground text-sm">Reading the drive…</p>
				),
			}}
		/>
	);
}

/** The footer line: what the choice adds up to, or what to do now. */
function status(x: ExportState): { text: ReactNode; warn: boolean } {
	if (x.run.isSuccess) {
		return {
			text: x.picked ? "The drive can be pulled out now" : "Eject the drive before unplugging it",
			warn: false,
		};
	}
	if (x.run.isPending) {
		return { text: "Keep the drive plugged in", warn: false };
	}
	if (x.review.isPending) {
		return { text: "Working out the changes…", warn: false };
	}
	if (x.review.changes) {
		return { text: <ReviewCounts diff={x.review.changes} />, warn: false };
	}
	if (x.count === 0) {
		return { text: "Choose playlists, tags or smart playlists", warn: false };
	}
	if (x.estimate.loading) {
		return { text: "Counting songs…", warn: false };
	}
	if (!x.fits) {
		return { text: "Probably too big for the drive", warn: true };
	}
	const { songs, toCopy } = x.estimate;
	const sizes = `${plural(songs, "song")}, ${toCopy.toLocaleString()} to copy`;
	if (x.removingCount > 0) {
		return {
			text: `${sizes}. Removes ${plural(x.removingCount, "other playlist")}`,
			warn: true,
		};
	}
	return { text: sizes, warn: false };
}

const MODES: readonly {
	value: UsbMode;
	icon: LucideIcon;
	title: string;
	detail: string;
	/** The detail as chips: what stays and what goes. */
	facts: readonly { tone: FactTone; text: string }[];
}[] = [
	{
		value: "add",
		icon: ListPlus,
		title: "Add to the drive",
		detail: "Playlists already on the drive stay.",
		facts: [{ tone: "kept", text: "Drive's playlists" }],
	},
	{
		value: "replacePlaylists",
		icon: ListX,
		title: "Replace the drive's playlists",
		detail: "Removes playlists not chosen here. Songs stay on the drive.",
		facts: [
			{ tone: "lost", text: "Unchosen playlists" },
			{ tone: "kept", text: "Songs" },
		],
	},
	{
		value: "replaceAll",
		icon: Trash2,
		title: "Replace playlists and delete songs",
		detail: "Removes playlists not chosen here, then deletes songs no exported playlist holds.",
		facts: [
			{ tone: "lost", text: "Unchosen playlists" },
			{ tone: "lost", text: "Songs in no playlist" },
		],
	},
];

function confirmLabel(mode: UsbMode, diff: UsbDiff): string {
	if (mode === "replaceAll" && diff.delete.length > 0) {
		return `Export and delete ${plural(diff.delete.length, "song")}`;
	}
	return mode === "add" ? "Export" : "Export and replace";
}

const MODE_MENU = "What happens on the drive";

/**
 * Review, with a menu beside it choosing what happens to what is already on the drive. The
 * choice is saved for the drive with the export.
 */
function ReviewSplitButton({ x }: { x: ExportState }) {
	const busy = x.review.isPending;
	const phone = usePhoneLayout();
	const setMode = (usbMode: UsbMode) => x.setDraft({ ...x.selection, usbMode });
	return (
		<ButtonGroup>
			<Button
				onClick={x.review.start}
				disabled={x.count === 0 || busy}
				{...tourTarget("usb-review")}
			>
				{busy ? "Checking the drive…" : `Review ${plural(x.count, "playlist")}`}
			</Button>
			{phone ? (
				<Button
					aria-label={MODE_MENU}
					aria-haspopup="menu"
					disabled={busy}
					style={{ paddingInline: "0.875rem" }}
					onClick={() =>
						openPhoneMenu({
							kind: "entries",
							name: MODE_MENU,
							head: (
								<SheetHead title={MODE_MENU}>
									You see every change before anything is written.
								</SheetHead>
							),
							entries: MODES.map((m) => ({
								label: m.title,
								icon: <m.icon />,
								checked: m.value === x.selection.usbMode,
								onSelect: () => setMode(m.value),
							})),
						})
					}
				>
					<ChevronDown />
				</Button>
			) : (
				<MenuRoot>
					<MenuTrigger
						disabled={busy}
						render={<Button aria-label={MODE_MENU} style={{ paddingInline: "0.5rem" }} />}
					>
						<ChevronDown />
					</MenuTrigger>
					<MenuPopup
						side="top"
						align="end"
						sideOffset={6}
						className="card-surface w-80 p-1.5 outline-none"
					>
						<MenuRadioGroup
							value={x.selection.usbMode}
							onValueChange={(v: string) => setMode(v as UsbMode)}
						>
							{MODES.map((m) => (
								<MenuRadioItem
									key={m.value}
									value={m.value}
									closeOnSelect
									className="flex cursor-default items-start gap-3 rounded-md px-2 py-2 outline-none data-[highlighted]:bg-muted"
								>
									<m.icon
										className={cn(
											"mt-0.5 size-4 shrink-0",
											m.value === "add" ? "text-muted-foreground" : "text-destructive",
										)}
									/>
									<span className="flex min-w-0 flex-1 flex-col gap-0.5">
										<span className="font-medium text-sm">{m.title}</span>
										<Facts label={m.detail}>
											{m.facts.map((f) => (
												<Fact key={f.text} tone={f.tone}>
													{f.text}
												</Fact>
											))}
										</Facts>
									</span>
									<MenuItemIndicator className="mt-0.5 text-primary">
										<Check className="size-4" />
									</MenuItemIndicator>
								</MenuRadioItem>
							))}
						</MenuRadioGroup>
						<Facts
							label={`You see every change before anything is written. Remembered for ${x.drive.name}.`}
							className="px-2 pt-1.5 pb-1"
						>
							<Fact tone="kept">Reviewed first</Fact>
							<Fact>Remembered for {x.drive.name}</Fact>
						</Facts>
					</MenuPopup>
				</MenuRoot>
			)}
		</ButtonGroup>
	);
}

function Footer({ x, onClose }: { x: ExportState; onClose: () => void }) {
	const line = status(x);
	return (
		<FormFooter status={line.text} warn={line.warn}>
			{x.run.isSuccess ? (
				<Button onClick={onClose}>Done</Button>
			) : (
				<>
					{x.review.changes ? (
						<Button variant="ghost" onClick={x.review.leave} disabled={x.run.isPending}>
							Back
						</Button>
					) : (
						<Button variant="ghost" onClick={onClose} disabled={x.run.isPending}>
							Cancel
						</Button>
					)}
					{x.review.changes ? (
						<Button
							variant={x.review.changes.delete.length > 0 ? "destructive" : "default"}
							onClick={() => x.run.mutate()}
							disabled={x.run.isPending}
							{...tourTarget("usb-run")}
						>
							{x.run.isPending ? "Exporting…" : confirmLabel(x.selection.usbMode, x.review.changes)}
						</Button>
					) : (
						<ReviewSplitButton x={x} />
					)}
				</>
			)}
		</FormFooter>
	);
}

/** Opens the export to a drive in the side panel. */
export function UsbExportButton({ drive }: { drive: UsbDrive }) {
	const detail = useDetail();
	const open = detail.view?.kind === "usbExport" && detail.view.mount === drive.mount;
	return (
		<Button
			size="sm"
			variant={open ? "secondary" : "default"}
			onClick={() =>
				open ? detail.close() : detail.open({ kind: "usbExport", mount: drive.mount })
			}
			disabled={!drive.writable}
			{...tourTarget("usb-export")}
		>
			<HardDriveUpload /> Export to drive…
		</Button>
	);
}

/**
 * The export to a drive, in the side panel: playlists and tags to choose, the formats, a review of
 * every change, then the run. It starts afresh each time it opens.
 */
export function UsbExportPanel({ mount, reviewing }: { mount: string; reviewing: boolean }) {
	const drive = useUsbDrives().data?.find((d) => d.mount === mount);
	const library = useUsbLibrary(drive?.hasLibrary ? mount : null);
	if (!drive) {
		return <EmptyState kind="gone" title="The drive is no longer connected" />;
	}
	return <UsbExportBody drive={drive} library={library.data} reviewing={reviewing} />;
}

function UsbExportBody({
	drive,
	library,
	reviewing,
}: {
	drive: UsbDrive;
	library: UsbLibrary | undefined;
	reviewing: boolean;
}) {
	const detail = useDetail();
	const x = useUsbExport(drive, library, true, reviewing);
	const close = () => {
		if (!x.run.isPending) {
			detail.close();
		}
	};
	return (
		<div className="flex min-h-full flex-col">
			<PanelBarTitle>
				<span className="truncate font-medium text-sm">
					{reviewing && x.review.changes ? "Review" : `Export to ${drive.name}`}
				</span>
			</PanelBarTitle>
			<div className="flex-1 space-y-5 pb-6">
				<SpaceMeter drive={drive} adding={x.run.isSuccess ? 0 : x.estimate.bytes} />
				{!x.review.changes && !x.run.isPending && !x.run.isSuccess && (
					<UsbOutputsSettings
						outputs={x.selection.usbOutputs}
						onChange={(usbOutputs) => x.setDraft({ ...x.selection, usbOutputs })}
						fileNames={x.selection.usbFolderFileNames}
						onFileNames={(usbFolderFileNames) => x.setDraft({ ...x.selection, usbFolderFileNames })}
					/>
				)}
				<Body x={x} onLeave={close} />
				{x.review.error && <ErrorLine>{String(x.review.error)}</ErrorLine>}
				{x.run.isError && <ErrorLine>{String(x.run.error)}</ErrorLine>}
			</div>
			<Footer x={x} onClose={close} />
		</div>
	);
}
