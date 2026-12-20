import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Navigate, useNavigate } from "@tanstack/react-router";
import {
	Eject,
	FolderOpen,
	FolderTree,
	HardDriveUpload,
	LibraryBig,
	Lock,
	Settings2,
	TriangleAlert,
	Usb,
} from "lucide-react";
import { type ReactNode, useId, useState } from "react";
import { BrandGlyph } from "#/components/brand-icon.tsx";
import { ConfirmDialog } from "#/components/confirm-dialog.tsx";
import { DestinationHeader, UsageRing } from "#/components/destination-header.tsx";
import { HeaderMenu } from "#/components/header-menu.tsx";
import { ListPlaceholder, Loaded, SongsPlaceholder } from "#/components/loaded.tsx";
import { EmptyState, ErrorLine, ErrorState, Page } from "#/components/page.tsx";
import { PlaceGone } from "#/components/place-page.tsx";
import { PlaceFill, PlaceRow } from "#/components/place-row.tsx";
import { type BarPart, Readout, ReadoutFigure, SplitBar } from "#/components/readout.tsx";
import { FieldRow, Group, Screen } from "#/components/screen.tsx";
import { SearchField } from "#/components/search-field.tsx";
import { StatusIcon } from "#/components/status-icon.tsx";
import { Button } from "#/components/ui/button.tsx";
import { ConfirmButton } from "#/components/ui/confirm-button.tsx";
import { Fact, Facts } from "#/components/ui/facts.tsx";
import { Hint } from "#/components/ui/hint.tsx";
import { Input } from "#/components/ui/input.tsx";
import {
	type DrivePlaylist,
	PhoneDrivePlaylists,
	PhoneDriveSongs,
	UsbBrowser,
} from "#/components/usb-browser.tsx";
import { ExportSearch, ExportSongsPage, UsbExportBody } from "#/components/usb-export.tsx";
import { Segmented } from "#/components/view-toggle.tsx";
import {
	forgetUsbDrive,
	pickUsbDrive,
	type UsbDiff,
	type UsbDrive,
	type UsbFormats,
	type UsbLibraryFormat,
	type UsbLibrarySummary,
	usbBackups,
	usbDeleteBackups,
	usbEject,
	usbFormats,
	usbReset,
	usbReveal,
} from "#/lib/api.ts";
import type { RowKey } from "#/lib/export-rows.ts";
import { formatBytes, stampedDay } from "#/lib/format.ts";
import { LIST_GROUP, useListMotion } from "#/lib/list-motion.ts";
import { PAGE_SIDES } from "#/lib/page-layout.ts";
import type { UsbTab } from "#/lib/place-routes.ts";
import { DRIVES_HAVE_TRASH, FILE_MANAGER } from "#/lib/platform.ts";
import { useDevice } from "#/lib/queries.ts";
import { usePhoneLayout } from "#/lib/use-phone-layout.ts";
import { refreshDrives, useUsbDrives, useUsbLibrary, useUsbNextExport } from "#/lib/use-usb.ts";
import { cn } from "#/lib/utils.ts";

const plural = (n: number, one: string, many: string) =>
	`${n.toLocaleString()} ${n === 1 ? one : many}`;

/** Asks for a drive in the phone's own picker, as a phone does not list what is plugged in. */
function PickDrive() {
	const queryClient = useQueryClient();
	const navigate = useNavigate();
	const pick = useMutation({
		mutationFn: pickUsbDrive,
		onSuccess: async (drive) => {
			if (drive !== null) {
				await queryClient.invalidateQueries({ queryKey: ["usb-drives"] });
				await navigate({ to: "/usb", search: { mount: drive.mount }, replace: true });
			}
		},
	});
	return (
		<Page title="USB drive" record="gear">
			<EmptyState
				icon={<Usb />}
				title="Plug in a drive, then pick it"
				action={
					<Button className="h-11" disabled={pick.isPending} onClick={() => pick.mutate()}>
						<Usb /> Pick the drive
					</Button>
				}
			>
				Pick the drive itself, not a folder on it.
			</EmptyState>
			{pick.isError && (
				<ErrorLine className={cn(PAGE_SIDES, "py-3")}>{String(pick.error)}</ErrorLine>
			)}
		</Page>
	);
}

/** What of a drive is open: the drive itself, or on a phone a page of songs over it. */
type DrivePageOf =
	| { kind: "drive"; tab: UsbTab }
	| ({ kind: "songs" } & SongsOf)
	/** The songs of a row of the Export tab. */
	| { kind: "export"; list: RowKey };

/** One plugged-in drive: its space, the rekordbox library on it, and export. */
export function UsbDrivePage({ mount, page }: { mount: string | undefined; page: DrivePageOf }) {
	const drives = useUsbDrives();
	const picked = useDevice().drives === "picked";
	const drive = picked ? drives.data?.[0] : drives.data?.find((d) => d.mount === mount);
	if (!drive && picked && !drives.isPending) {
		return <PickDrive />;
	}
	if (!drive) {
		return (
			<PlaceGone
				section="gear"
				what="drives"
				read={drives}
				icon={<Usb />}
				title="Drive unplugged"
			/>
		);
	}
	switch (page.kind) {
		case "drive":
			return <DriveDetail drive={drive} tab={page.tab} />;
		case "songs":
			return <DriveSongsPage drive={drive} playlist={page.playlist} format={page.format} />;
		case "export":
			return <ExportSongsPage drive={drive} list={page.list} />;
	}
}

/** A page of the drive's songs on a phone: which playlist, of which of its libraries. */
interface SongsOf {
	playlist: DrivePlaylist;
	format: UsbLibraryFormat | undefined;
}

function DriveSongsPage({ drive, playlist, format }: SongsOf & { drive: UsbDrive }) {
	const library = useUsbLibrary(drive.mount, format);
	if (library.data === undefined) {
		return (
			<Page title="Songs" record="gear">
				<Loaded
					queries={[library]}
					what="the drive's library"
					phonePlaceholder={<SongsPlaceholder />}
				>
					{() => null}
				</Loaded>
			</Page>
		);
	}
	return (
		<PhoneDriveSongs
			mount={drive.mount}
			library={library.data}
			playlist={playlist}
			editable={isEditable(drive, format)}
		/>
	);
}

/** Playlists are edited in rekordbox's library, which the others follow. */
const isEditable = (drive: UsbDrive, format: UsbLibraryFormat | undefined) =>
	drive.writable && (format === undefined || isRekordbox(format));

/**
 * The drives plugged in, when none is named: the only one opens at once, and with none the page
 * says to plug one in. Once several were listed it stays a list, so ejecting one does not open
 * the other. A phone asks for its drive in its own picker instead.
 */
export function UsbDrivesPage() {
	const drives = useUsbDrives();
	const picked = useDevice().drives === "picked";
	const [listed, setListed] = useState(false);
	if (!listed && (drives.data?.length ?? 0) > 1) {
		setListed(true);
	}
	if (picked) {
		return <UsbDrivePage mount={undefined} page={{ kind: "drive", tab: "contents" }} />;
	}
	const list = drives.data;
	const only = list?.length === 1 ? list[0] : undefined;
	if (!listed && only !== undefined) {
		// In place of the page being opened, so the page change already under way carries it in.
		return <Navigate to="/usb" search={{ mount: only.mount }} replace viewTransition={false} />;
	}
	return (
		<Page title="USB drives" record="gear">
			<Loaded queries={[drives]} what="drives">
				{(plugged) =>
					plugged.length === 0 ? (
						<EmptyState icon={<Usb />} title="Plug in a USB drive" />
					) : (
						<DriveList drives={plugged} />
					)
				}
			</Loaded>
		</Page>
	);
}

function DriveList({ drives }: { drives: readonly UsbDrive[] }) {
	// A drive plugged in or pulled out slides the others into their new places.
	const moveRows = useListMotion();
	return (
		<div ref={moveRows}>
			<Group title="Plugged in" titleHidden>
				<div {...LIST_GROUP} className="divide-y divide-hairline">
					{drives.map((d) => (
						<DriveRow key={d.mount} drive={d} />
					))}
				</div>
			</Group>
		</div>
	);
}

function DriveRow({ drive }: { drive: UsbDrive }) {
	const navigate = useNavigate();
	const queryClient = useQueryClient();
	const eject = useMutation({
		mutationFn: () => usbEject(drive.mount),
		onSuccess: () => queryClient.invalidateQueries({ queryKey: ["usb-drives"] }),
	});
	const open = () => void navigate({ to: "/usb", search: { mount: drive.mount } });
	return (
		<PlaceRow
			brand="usb"
			name={drive.name}
			where={[
				"CDJ USB",
				drive.filesystem.toUpperCase(),
				drive.hasLibrary ? "" : "no rekordbox library yet",
				drive.writable ? "" : "read-only",
			]
				.filter(Boolean)
				.join(", ")}
			fill={
				<PlaceFill
					value={drive.totalBytes - drive.freeBytes}
					total={drive.totalBytes}
					label={`${formatBytes(drive.freeBytes)} free`}
				/>
			}
			status={eject.isError ? <ErrorLine compact>{String(eject.error)}</ErrorLine> : "Plugged in"}
			action={
				<Button size="sm" variant="outline" onClick={open}>
					Browse
				</Button>
			}
			open={open}
			menu={[
				{
					label: eject.isPending ? "Ejecting…" : "Eject",
					icon: <Eject />,
					disabled: eject.isPending,
					onSelect: () => eject.mutate(),
				},
			]}
		/>
	);
}

function DriveTabs({ drive, tab }: { drive: UsbDrive; tab: UsbTab }) {
	const navigate = useNavigate();
	return (
		<Segmented
			ruled={false}
			value={tab}
			onChange={(next) =>
				void navigate({
					to: "/usb",
					search: { mount: drive.mount, ...(next !== "contents" && { tab: next }) },
					// A tab is only another view of the page.
					replace: true,
				})
			}
			label="Drive view"
			items={[
				{ value: "contents", label: "Contents", icon: <LibraryBig /> },
				{
					value: "export",
					label: "Export",
					icon: <HardDriveUpload />,
					tour: "usb-export",
				},
				{ value: "settings", label: "Settings", icon: <Settings2 /> },
			]}
		/>
	);
}

const TAB_ROW_SEARCH = "mb-1.5 ml-auto w-full min-w-0 max-w-xs shrink";

/** The tabs, with a computer's search at the row's end, as on the Library's page. */
function DriveTabRow({
	drive,
	tab,
	children,
}: {
	drive: UsbDrive;
	tab: UsbTab;
	children: ReactNode;
}) {
	const tabs = <DriveTabs drive={drive} tab={tab} />;
	return usePhoneLayout() ? (
		tabs
	) : (
		<div className="flex min-w-0 items-end gap-4 overflow-hidden">
			{tabs}
			{children}
		</div>
	);
}

function ActionErrors({ actions }: { actions: ReturnType<typeof useDriveActions> }) {
	return [actions.reveal, actions.eject].map(
		({ isError, error }) =>
			isError && (
				<ErrorLine key={String(error)} className={cn(PAGE_SIDES, "shrink-0 py-3")}>
					{String(error)}
				</ErrorLine>
			),
	);
}

/** The libraries the drive holds and the one looked at. */
function useDriveLibrary(drive: UsbDrive) {
	const formats = useQuery({
		queryKey: ["usb-formats", drive.mount],
		queryFn: () => usbFormats(drive.mount),
	});
	const present = formats.data ? presentFormats(formats.data) : [];
	const [picked, setPicked] = useState<FormatKey | null>(null);
	// The one picked while it is still there, else the first the drive holds.
	const format = present.find((f) => f === picked) ?? present[0];
	const library = useUsbLibrary(drive.hasLibrary ? drive.mount : null, format);
	return { formats, present, format, setPicked, library };
}

function DriveDetail({ drive, tab }: { drive: UsbDrive; tab: UsbTab }) {
	const { formats, present, format, setPicked, library } = useDriveLibrary(drive);
	const [query, setQuery] = useState("");
	const actions = useDriveActions(drive);
	const phone = usePhoneLayout();
	const browsing = !phone && tab === "contents" && library.data !== undefined && drive.hasLibrary;
	const exporting = !phone && tab === "export";
	return (
		<Screen
			// Fills the well: the two columns of songs and of an export each scroll on their own.
			className={browsing || exporting ? "flex flex-col sm:[scrollbar-gutter:auto]" : undefined}
			header={
				<DriveHeader
					drive={drive}
					driveActions={actions}
					tabs={
						<DriveTabRow drive={drive} tab={tab}>
							{browsing && (
								<SearchField
									className={TAB_ROW_SEARCH}
									value={query}
									onChange={setQuery}
									placeholder="Search the drive's songs"
								/>
							)}
							{exporting && <ExportSearch drive={drive} className={TAB_ROW_SEARCH} />}
						</DriveTabRow>
					}
				/>
			}
		>
			<ActionErrors actions={actions} />
			{tab === "export" && <UsbExportBody drive={drive} />}
			{tab === "settings" && <DriveSettings drive={drive} />}
			{tab === "contents" && (
				<DriveContents
					drive={drive}
					library={library}
					query={query}
					filter={
						formats.data &&
						present.length > 0 && (
							<FormatFilter
								formats={formats.data}
								present={present}
								value={format}
								onChange={setPicked}
							/>
						)
					}
					format={format}
					editable={isEditable(drive, format)}
				/>
			)}
		</Screen>
	);
}

/** The Contents tab: the drive's figures, then the library picked, or why there is none. */
function DriveContents({
	drive,
	library,
	query,
	filter,
	format,
	editable,
}: {
	drive: UsbDrive;
	library: ReturnType<typeof useUsbLibrary>;
	query: string;
	filter: ReactNode;
	format: UsbLibraryFormat | undefined;
	editable: boolean;
}) {
	const phone = usePhoneLayout();
	let body: ReactNode;
	if (!drive.hasLibrary) {
		body = <EmptyState icon={<LibraryBig />} title="No library yet" />;
	} else if (phone) {
		body = (
			<Loaded
				queries={[library]}
				what="the drive's library"
				phonePlaceholder={
					<Group>
						<ListPlaceholder rows={4} />
					</Group>
				}
			>
				{(shown) => (
					<>
						{filter && <div className={cn(PAGE_SIDES, "pt-4")}>{filter}</div>}
						<PhoneDrivePlaylists
							mount={drive.mount}
							library={shown}
							format={format}
							editable={editable}
						/>
					</>
				)}
			</Loaded>
		);
	} else if (library.isError) {
		body = <ErrorState error={String(library.error)} onRetry={() => void library.refetch()} />;
	} else if (!library.data) {
		body = <EmptyState kind="loading" title="Reading library…" />;
	} else {
		body = (
			<UsbBrowser
				mount={drive.mount}
				library={library.data}
				editable={editable}
				query={query}
				filter={filter}
			/>
		);
	}
	return (
		<>
			<DriveReadout drive={drive} />
			{body}
		</>
	);
}

/**
 * A drive's space in parts: its songs (`songBytes`, unknown before its library is read), the
 * rest of what is used, and what the next export adds, as far as it fits.
 */
function spaceParts(
	drive: UsbDrive,
	songBytes: number | undefined,
	next: UsbDiff | null,
): BarPart[] {
	const songs = songBytes ?? 0;
	const rest = Math.max(0, drive.totalBytes - drive.freeBytes - songs);
	const tooBig = next !== null && next.copyBytes > drive.freeBytes;
	return [
		{ size: songs, fill: "bg-primary", label: `songs ${formatBytes(songs)}` },
		{
			size: rest,
			fill: "bg-muted-foreground/50",
			label: `${songBytes === undefined ? "used" : "other"} ${formatBytes(rest)}`,
		},
		next === null
			? { size: 0, fill: "bg-warning", label: null }
			: {
					size: Math.min(next.copyBytes, drive.freeBytes),
					fill: "bg-warning",
					label: `${plural(next.copySongs, "song", "songs")} to add ${formatBytes(next.copyBytes)}${tooBig ? ", more than is free" : ""}`,
					tone: tooBig ? "bad" : undefined,
				},
	];
}

/**
 * The Contents tab's figures: the drive's space split into its songs, the songs the next export
 * adds and everything else, then how many songs and playlists it holds.
 */
function DriveReadout({ drive }: { drive: UsbDrive }) {
	const phone = usePhoneLayout();
	const read = useUsbLibrary(drive.hasLibrary ? drive.mount : null);
	const library = read.data;
	// On a phone these figures take a row of their own, which is held while they are read.
	const held = phone && drive.hasLibrary && read.isPending;
	const next = useUsbNextExport(drive).data ?? null;
	const full = drive.totalBytes > 0 && drive.freeBytes / drive.totalBytes < 0.1;
	return (
		<Readout label="The drive in figures">
			<ReadoutFigure
				wide
				value={formatBytes(drive.freeBytes)}
				of=" free"
				label={`of ${formatBytes(drive.totalBytes)}`}
				tone={full ? "warn" : undefined}
			>
				<SplitBar
					total={drive.totalBytes}
					parts={spaceParts(
						drive,
						library?.tracks.reduce((n, t) => n + t.fileSize, 0),
						next,
					)}
				/>
			</ReadoutFigure>
			{(library || held) && (
				<>
					<ReadoutFigure
						value={library?.tracks.length.toLocaleString() ?? "–"}
						label="songs on the drive"
					/>
					<ReadoutFigure
						value={library?.playlists.filter((p) => !p.isFolder).length.toLocaleString() ?? "–"}
						label="playlists"
					/>
				</>
			)}
			{next !== null && (
				<ReadoutFigure
					value={next.copySongs.toLocaleString()}
					label="to add at the next Export"
					tone={next.copyBytes > drive.freeBytes ? "bad" : undefined}
				/>
			)}
		</Readout>
	);
}

function SpaceBar({ drive }: { drive: UsbDrive }) {
	return (
		<UsageRing
			value={drive.totalBytes - drive.freeBytes}
			total={drive.totalBytes}
			warnAbove={0.9}
			hint={`${formatBytes(drive.freeBytes)} free of ${formatBytes(drive.totalBytes)}`}
		>
			{formatBytes(drive.freeBytes)} free
		</UsageRing>
	);
}

function ejectLabel(picked: boolean, pending: boolean): string {
	if (picked) {
		return "Done with this drive";
	}
	return pending ? "Ejecting…" : "Eject";
}

/** Show in the file manager and eject, from the header's menu; their errors show in the well. */
function useDriveActions(drive: UsbDrive) {
	const queryClient = useQueryClient();
	const picked = useDevice().drives === "picked";
	const reveal = useMutation({ mutationFn: () => usbReveal(drive.mount) });
	// A picked drive is only let go of: the phone ejects nothing, and it is pulled out as it is.
	const eject = useMutation({
		mutationFn: () => (picked ? forgetUsbDrive(drive.mount) : usbEject(drive.mount)),
		onSuccess: () => queryClient.invalidateQueries({ queryKey: ["usb-drives"] }),
	});
	return { picked, reveal, eject };
}

function DriveHeader({
	drive,
	driveActions: { picked, reveal, eject },
	tabs,
}: {
	drive: UsbDrive;
	driveActions: ReturnType<typeof useDriveActions>;
	tabs: ReactNode;
}) {
	return (
		<DestinationHeader
			section="gear"
			place={`usb:${drive.mount}`}
			record="gear"
			brand="usb"
			title={drive.name}
			titleHint={[drive.mount, drive.filesystem?.toUpperCase()].filter(Boolean).join(" · ")}
			meta={
				<>
					<SpaceBar drive={drive} />
					{!drive.writable && <StatusIcon icon={<Lock />} tone="warning" label="Read-only" />}
				</>
			}
			actions={
				<>
					<HeaderMenu
						size="sm"
						entries={[
							!picked && {
								label: `Show in ${FILE_MANAGER}`,
								icon: <FolderOpen />,
								onSelect: () => reveal.mutate(),
							},
							{
								label: ejectLabel(picked, eject.isPending),
								icon: <Eject />,
								onSelect: () => eject.mutate(),
								disabled: eject.isPending,
							},
						]}
					/>
				</>
			}
			tabs={tabs}
		/>
	);
}

const FORMATS = [
	{
		key: "deviceLibrary",
		brand: "rekordbox",
		name: "Device Library",
		file: "export.pdb",
		players:
			"CDJ-3000, XDJ-XZ, XDJ-RX3, XDJ-RR, XDJ-1000MK2, XDJ-700, CDJ-900NXS2, CDJ-2000NXS2 and older",
	},
	{
		key: "oneLibrary",
		brand: "rekordbox",
		name: "OneLibrary",
		file: "exportLibrary.db",
		players: "CDJ-3000X, Opus Quad, XDJ-AZ, Omnis Duo",
	},
	{
		key: "serato",
		brand: "serato",
		name: "Serato",
		file: "_Serato_/database V2",
		players: "Serato DJ, on a computer or a controller it drives",
		holds: ["song", "crate"],
	},
	{
		key: "virtualDj",
		brand: "virtualdj",
		name: "VirtualDJ",
		file: "VirtualDJ/database.xml",
		players: "VirtualDJ, on a computer or a controller it drives",
		holds: ["song", "list"],
	},
	{
		key: "gemini",
		brand: "gemini",
		name: "Gemini",
		file: "GEMINI/gemini_bd.sqlite",
		players: "Gemini MDJ-500, MDJ-600, MDJ-900, MDJ-1000 (MP3 and WAV only)",
	},
	{
		key: "playlistFolders",
		brand: null,
		name: "Folders",
		file: "Playlists/",
		players: "Any player that browses folders, such as the MDJ-500",
		holds: ["song", "folder"],
	},
] as const satisfies readonly {
	key: string;
	/** The software that reads it, whose mark stands for it; none for plain folders. */
	brand: "rekordbox" | "serato" | "virtualdj" | "gemini" | null;
	name: string;
	file: string;
	players: string;
	/** What the format calls its songs and playlists, when not that. */
	holds?: readonly [string, string];
}[];

type FormatKey = (typeof FORMATS)[number]["key"];

function summaryText(s: UsbLibrarySummary, holds: readonly [string, string]): string {
	const count = (n: number, one: string) => plural(n, one, `${one}s`);
	return s.tracks === 0 ? "Empty" : `${count(s.tracks, holds[0])}, ${count(s.playlists, holds[1])}`;
}

/** What to tell the user when rekordbox's two formats do not cover every player with the same songs. */
function formatsAdvice(f: UsbFormats): string | null {
	const pdb = f.deviceLibrary;
	const one = f.oneLibrary;
	if (pdb && one && pdb.tracks !== one.tracks) {
		return `The two libraries differ (${pdb.tracks.toLocaleString()} and ${one.tracks.toLocaleString()} songs), so players show different songs. A CDJ-3000 on firmware 3.30 reads the OneLibrary first. Export from dubpl8 to write both from one list.`;
	}
	if (pdb && pdb.tracks > 0 && !one) {
		return "OneLibrary-only players show nothing from this drive. Export to add it.";
	}
	if (one && one.tracks > 0 && !pdb) {
		return "The CDJ-3000 and older players show nothing from this drive. Export to add a Device Library.";
	}
	return null;
}

type Tone = "ok" | "off" | "warn" | "error";

interface FormatStatus {
	/** Short figure for the pill: "41", "None", "Error". */
	short: string;
	text: string;
	tone: Tone;
	error?: string;
}

function formatStatus(
	f: UsbFormats | undefined,
	failed: boolean,
	format: (typeof FORMATS)[number],
): FormatStatus {
	const key: FormatKey = format.key;
	if (!f) {
		return failed
			? { short: "?", text: "Could not check", tone: "off" }
			: { short: "…", text: "Checking…", tone: "off" };
	}
	const error = key === "playlistFolders" ? null : f[`${key}Error`];
	if (error) {
		return { short: "Unreadable", text: "Could not be read", tone: "error", error };
	}
	const summary = f[key];
	if (!summary) {
		return { short: "None", text: "Not on this drive", tone: "off" };
	}
	return {
		short: summary.tracks.toLocaleString(),
		text: summaryText(summary, "holds" in format ? format.holds : ["song", "playlist"]),
		tone: summary.tracks > 0 ? "ok" : "off",
	};
}

/** The formats the drive holds a library in, or could not read, in the filter's order. */
function presentFormats(f: UsbFormats): FormatKey[] {
	return FORMATS.filter((format) => {
		const error = format.key === "playlistFolders" ? null : f[`${format.key}Error`];
		return f[format.key] !== null || error !== null;
	}).map((format) => format.key);
}

const isRekordbox = (key: FormatKey) => key === "deviceLibrary" || key === "oneLibrary";

/**
 * Which of the drive's libraries the page shows: one chip for each it holds, with its song count;
 * hovering says which players read it. A library that could not be read cannot be picked.
 */
function FormatFilter({
	formats,
	present,
	value,
	onChange,
}: {
	formats: UsbFormats;
	present: readonly FormatKey[];
	value: FormatKey | undefined;
	onChange: (key: FormatKey) => void;
}) {
	const advice = formatsAdvice(formats);
	return (
		// One line that scrolls sideways when the chips do not fit, so the bar keeps its height.
		<div className="no-scrollbar flex items-center gap-1.5 overflow-x-auto">
			<span className="mr-1 shrink-0 text-muted-foreground text-xs">Library</span>
			{FORMATS.filter((f) => present.includes(f.key)).map((format) => {
				const status = formatStatus(formats, false, format);
				const warn = advice !== null && isRekordbox(format.key);
				const on = value === format.key;
				return (
					<Hint
						key={format.key}
						side="bottom"
						label={status.text}
						detail={
							<>
								<p>Read by {format.players}.</p>
								{status.error && <p>{status.error}</p>}
								{warn && <p>{advice}</p>}
							</>
						}
					>
						<button
							type="button"
							aria-pressed={on}
							disabled={status.tone === "error"}
							onClick={() => onChange(format.key)}
							className={cn(
								"flex h-7 pointer-coarse:h-9 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border px-2.5 text-xs outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring/60 disabled:opacity-50",
								on
									? "border-primary/40 bg-primary/15 text-foreground"
									: "text-muted-foreground hover:bg-muted hover:text-foreground",
							)}
						>
							{(warn || status.tone === "error") && (
								<TriangleAlert
									aria-hidden="true"
									className={cn(
										"size-3.5",
										status.tone === "error" ? "text-destructive" : "text-warning",
									)}
								/>
							)}
							{format.brand ? (
								<BrandGlyph brand={format.brand} className="size-4" />
							) : (
								<FolderTree aria-hidden="true" className="size-4" />
							)}
							{format.name}
							<span className="tabular-nums opacity-70">{status.short}</span>
						</button>
					</Hint>
				);
			})}
		</div>
	);
}

function DriveSettings({ drive }: { drive: UsbDrive }) {
	return (
		<>
			{!drive.writable && (
				<Facts
					label="The drive is read-only, so nothing here can change it."
					className={cn(PAGE_SIDES, "flex border-hairline border-b py-3")}
				>
					<Fact tone="warn">Read-only drive</Fact>
				</Facts>
			)}
			<Group title="Drive" titleHidden>
				<BackupsRow drive={drive} />
				<ResetRow drive={drive} />
			</Group>
		</>
	);
}

/** The copies of earlier libraries each export keeps, and a way to clear out all but the newest. */
function BackupsRow({ drive }: { drive: UsbDrive }) {
	const queryClient = useQueryClient();
	const key = ["usb-backups", drive.mount];
	const backups = useQuery({ queryKey: key, queryFn: () => usbBackups(drive.mount) });
	const prune = useMutation({
		mutationFn: () => usbDeleteBackups(drive.mount, 1),
		onSuccess: async (left) => {
			queryClient.setQueryData(key, left);
			await queryClient.invalidateQueries({ queryKey: ["usb-drives"] });
		},
	});
	const b = backups.data;
	let hint: ReactNode = "Checking…";
	if (b) {
		hint =
			b.count === 0
				? "None yet"
				: `${plural(b.count, "copy", "copies")}, ${formatBytes(b.bytes)}, newest ${b.latest === null ? "unknown" : stampedDay(b.latest)}`;
	}
	const older = (b?.count ?? 0) - 1;
	return (
		<FieldRow label="Library backups" description={hint} align="center">
			<ConfirmButton
				size="sm"
				variant="outline"
				disabled={!drive.writable || older < 1 || prune.isPending}
				destructive
				confirmLabel={`Delete ${plural(older, "older backup", "older backups")}`}
				consequence={
					<Facts label="The newest backup stays. The others are deleted for good.">
						<Fact tone="kept">Newest backup</Fact>
						<Fact tone="lost">Older ones, for good</Fact>
					</Facts>
				}
				onConfirm={() => {
					prune.reset();
					prune.mutate();
				}}
			>
				Delete older
			</ConfirmButton>
			{prune.isError && <ErrorLine>{String(prune.error)}</ErrorLine>}
			{backups.isError && <ErrorLine>{String(backups.error)}</ErrorLine>}
		</FieldRow>
	);
}

/** What a drive reset takes off the drive. */
const RESET_REMOVES = [
	"rekordbox libraries",
	"Serato, VirtualDJ, Gemini",
	"Analysis",
	"Artwork",
	"Contents and Playlists songs",
] as const;

/**
 * Starts the drive afresh. Everything an export puts there (both libraries, analysis files,
 * artwork, the songs in Contents) goes to the drive's Trash, after typing the drive's name.
 */
function ResetRow({ drive }: { drive: UsbDrive }) {
	const queryClient = useQueryClient();
	const [asking, setAsking] = useState(false);
	const [typed, setTyped] = useState("");
	const field = useId();
	const reset = useMutation({
		mutationFn: () => usbReset(drive.mount),
		onSuccess: async () => {
			setAsking(false);
			setTyped("");
			await refreshDrives(queryClient);
		},
	});
	const empty = !(drive.hasLibrary || drive.hasOneLibrary);
	return (
		<FieldRow label="Reset drive" align="center">
			<Button
				size="sm"
				variant="outline"
				className="border-destructive/40 text-destructive hover:bg-destructive/10"
				disabled={!drive.writable || empty}
				onClick={() => {
					reset.reset();
					setAsking(true);
				}}
			>
				Reset drive…
			</Button>
			{asking && (
				<ConfirmDialog
					title={`Reset ${drive.name}?`}
					confirmLabel={reset.isPending ? "Resetting…" : "Reset drive"}
					destructive
					busy={reset.isPending || typed.trim() !== drive.name}
					onCancel={() => {
						setAsking(false);
						setTyped("");
					}}
					onConfirm={() => reset.mutate()}
				>
					<div className="space-y-3">
						<Facts
							label={
								DRIVES_HAVE_TRASH
									? "Every library, analysis file, artwork and song moves to the drive's Trash. Empty it to free the space."
									: "Every library, analysis file, artwork and song is deleted for good. USB drives have no Recycle Bin."
							}
						>
							{RESET_REMOVES.map((item) => (
								<Fact key={item} tone="lost">
									{item}
								</Fact>
							))}
							{DRIVES_HAVE_TRASH ? (
								<Fact tone="kept">Restorable from the drive's Trash</Fact>
							) : (
								<Fact tone="warn">Deleted for good, no Recycle Bin</Fact>
							)}
							<Fact tone="kept">Player settings</Fact>
						</Facts>
						<div className="space-y-1.5">
							<label htmlFor={field} className="block text-foreground text-xs">
								Type <span className="font-medium">{drive.name}</span> to confirm
							</label>
							<Input
								id={field}
								value={typed}
								autoFocus
								onChange={(e) => setTyped(e.target.value)}
								onKeyDown={(e) => {
									if (e.key === "Enter" && typed.trim() === drive.name && !reset.isPending) {
										reset.mutate();
									}
								}}
							/>
						</div>
						{reset.isError && <ErrorLine>{String(reset.error)}</ErrorLine>}
					</div>
				</ConfirmDialog>
			)}
		</FieldRow>
	);
}
