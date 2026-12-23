import { MenuItemIndicator, MenuRadioGroup, MenuRadioItem, MenuTrigger } from "@ui-sdk/react/menu";
import { Check, ChevronDown, Lock } from "lucide-react";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { EffectText, ExportList } from "#/components/export-list.tsx";
import { ExportSongs } from "#/components/export-songs.tsx";
import { FormFooter } from "#/components/form-frame.tsx";
import { ListPlaceholder, Loaded } from "#/components/loaded.tsx";
import { EmptyLine, EmptyState, ErrorLine, Page } from "#/components/page.tsx";
import { PageHeader } from "#/components/page-header.tsx";
import { SheetHead } from "#/components/phone/bottom-sheet.tsx";
import { Group, Screen } from "#/components/screen.tsx";
import { SearchField } from "#/components/search-field.tsx";
import { Button } from "#/components/ui/button.tsx";
import { ConfirmButton } from "#/components/ui/confirm-button.tsx";
import { EffectList } from "#/components/ui/explainer.tsx";
import { MenuPopup, MenuRoot } from "#/components/ui/popup.tsx";
import { ExportSteps, ExportSummary } from "#/components/usb-export-run.tsx";
import { UsbFormatChips } from "#/components/usb-format-chips.tsx";
import { WordTags } from "#/components/word-tags.tsx";
import type { ExportSelection, SongRef, UsbDiff, UsbDrive, UsbMode } from "#/lib/api.ts";
import { copyLine, exportQuestion, exportSpace } from "#/lib/export-question.ts";
import {
	chosenCount,
	type DriveRow,
	type ExportGroups,
	type ExportSources,
	exportGroups,
	isChosen,
	type LibraryRow,
	type RowKey,
	rowCount,
	rowPath,
	type SongGroup,
	songGroups,
} from "#/lib/export-rows.ts";
import { plural } from "#/lib/export-selection.ts";
import { formatBytes } from "#/lib/format.ts";
import { LIST_GROUP, useListMotion } from "#/lib/list-motion.ts";
import { PAGE_SIDES } from "#/lib/page-layout.ts";
import { openPhoneMenu } from "#/lib/phone-menu.ts";
import { useDevice } from "#/lib/queries.ts";
import { tourTarget } from "#/lib/tutorial-script.ts";
import { typeScale } from "#/lib/type-scale.ts";
import { usePhoneLayout } from "#/lib/use-phone-layout.ts";
import { useSwapMotion } from "#/lib/use-swap-motion.ts";
import {
	originOf,
	type UsbExportTab,
	useExportDraft,
	useExportListSongs,
	useUsbExport,
	useUsbExportRun,
} from "#/lib/use-usb-export.ts";
import { cn } from "#/lib/utils.ts";

/** Lists longer than this can be searched. */
const SEARCH_FROM = 8;
/** How long working out a change takes before Export looks switched off, so ticking never blinks it. */
const SLOW_PREVIEW_MS = 500;

/**
 * The Export tab of a drive: the formats as chips, what to export with what that changes on the
 * drive, the songs of the row in focus, and what it adds up to. While an export runs, and until
 * its summary is put away, it shows that instead.
 */
export function UsbExportBody({ drive }: { drive: UsbDrive }) {
	const x = useUsbExport(drive);
	const status = x.run.latest?.status;
	const stage = status === "pending" || status === "success" ? status : "choosing";
	const swap = useSwapMotion(stage, "folds-in");
	return (
		<div key={stage} className={cn("contents", swap)}>
			<ExportStage x={x} />
		</div>
	);
}

function ExportStage({ x }: { x: UsbExportTab }) {
	const { drive } = x;
	const picked = useDevice().drives === "picked";
	const run = x.run.latest;
	if (run?.status === "pending" && run.variables) {
		return (
			<RunColumn>
				<ExportSteps outputs={run.variables.usbOutputs} />
				<FormFooter status="Keep the drive plugged in" />
			</RunColumn>
		);
	}
	if (run?.status === "success" && run.data) {
		return (
			<RunColumn>
				<ExportSummary report={run.data} drive={drive} />
				<FormFooter
					status={
						picked ? "The drive can be pulled out now" : "Eject the drive before unplugging it"
					}
				>
					<Button onClick={x.run.dismiss}>Done</Button>
				</FormFooter>
			</RunColumn>
		);
	}
	if (!drive.writable) {
		return <EmptyState icon={<Lock />} title="This drive is read-only" />;
	}
	return (
		<Loaded
			queries={x.queries}
			what="what can be exported"
			phonePlaceholder={
				<Group>
					<ListPlaceholder rows={6} />
				</Group>
			}
		>
			{() =>
				x.sources && x.selection ? (
					<Chooser
						x={x}
						sources={x.sources}
						selection={x.selection}
						failed={run?.status === "error" ? String(run.error) : null}
					/>
				) : null
			}
		</Loaded>
	);
}

function RunColumn({ children }: { children: ReactNode }) {
	return <div className="mx-auto w-full max-w-lg px-5 py-8 max-sm:py-5">{children}</div>;
}

function Chooser({
	x,
	sources,
	selection,
	failed,
}: {
	x: UsbExportTab;
	sources: ExportSources;
	selection: ExportSelection;
	/** Why the last export did not finish. */
	failed: string | null;
}) {
	const phone = usePhoneLayout();
	const moveParts = useListMotion();
	const { diff } = x.preview;
	const groups = useMemo(
		() => exportGroups({ sources, selection, diff, openTags: x.openTags, query: x.query }),
		[sources, selection, diff, x.openTags, x.query],
	);
	const rows = rowsOf(groups);
	const focus = rows.find((row) => row.key === x.focus) ?? firstRow(groups);
	const list =
		rows.length === 0 ? (
			<NothingListed query={x.query} />
		) : (
			<ExportList
				groups={groups}
				selection={selection}
				onChoose={x.choose}
				openTags={x.openTags}
				onOpenTags={x.setOpenTags}
				songs={{
					focus: focus?.key ?? null,
					onFocus: x.setFocus,
					pageOf: (key) => ({
						to: "/usb",
						search: { mount: x.drive.mount, tab: "export", list: key },
					}),
				}}
				className={cn("pb-6", !phone && "min-w-0 flex-1 sm:overflow-y-auto sm:overscroll-contain")}
			/>
		);
	return (
		<div ref={moveParts} className="sm:flex sm:min-h-0 sm:flex-1 sm:flex-col">
			<div
				{...LIST_GROUP}
				className={cn(
					PAGE_SIDES,
					"flex shrink-0 flex-wrap items-center gap-x-4 gap-y-2 py-2.5 max-sm:gap-1.5 sm:border-hairline sm:border-b max-sm:pt-4",
				)}
			>
				<UsbFormatChips selection={selection} onChoose={x.choose} />
				{diff !== null && diff.geminiUnplayable > 0 && (
					<p className="text-pretty text-warning text-xs">
						Gemini players cannot load {plural(diff.geminiUnplayable, "song")}: not MP3 or WAV
					</p>
				)}
				{phone && rowCount(sources, diff) > SEARCH_FROM && (
					// Beside the last chips while folded, a row of its own once open.
					<div className="flex flex-1 has-data-search-open:basis-full">
						<ExportSearch drive={x.drive} />
					</div>
				)}
			</div>
			<Problems x={x} failed={failed} />
			<WordTags
				tags={x.wordTags}
				lists={sources.lists}
				className={cn(PAGE_SIDES, "border-hairline border-b py-2.5")}
			/>
			{phone ? (
				list
			) : (
				<div className="flex min-h-0 flex-1">
					{list}
					{focus && <SongsPane x={x} sources={sources} selection={selection} row={focus} />}
				</div>
			)}
			<ExportFooter x={x} sources={sources} selection={selection} />
		</div>
	);
}

const rowsOf = (groups: ExportGroups): (LibraryRow | DriveRow)[] => [
	...groups.library.flatMap((group) => group.rows),
	...groups.drive,
];

/** The row whose songs show before one is pressed: the first that is exported. */
function firstRow(groups: ExportGroups) {
	const library = groups.library.flatMap((group) => group.rows);
	return library.find((row) => row.chosen) ?? library[0] ?? groups.drive[0];
}

function NothingListed({ query }: { query: string }) {
	return (
		<div className="min-w-0 flex-1">
			{query.trim() === "" ? (
				<EmptyState title="No playlists or tags with songs yet" />
			) : (
				<EmptyState kind="search" query={query} title={`Nothing named “${query.trim()}”`} />
			)}
		</div>
	);
}

/** What went wrong: the last export, or working out what the next one changes. */
function Problems({ x, failed }: { x: UsbExportTab; failed: string | null }) {
	const unread = x.preview.error;
	if (failed === null && unread === null) {
		return null;
	}
	return (
		<div className={cn(PAGE_SIDES, "shrink-0 space-y-2 border-hairline border-b py-3")}>
			{failed !== null && <ErrorLine>Export failed: {failed}</ErrorLine>}
			{unread !== null && (
				<div className="flex items-start justify-between gap-4">
					<ErrorLine>{unread}</ErrorLine>
					<Button size="sm" variant="outline" onClick={x.preview.retry}>
						Try again
					</Button>
				</div>
			)}
		</div>
	);
}

/** Filters every group of the list, while it shows; in the page's tab row, or over a phone's list. */
export function ExportSearch({ drive, className }: { drive: UsbDrive; className?: string }) {
	const { draft, change } = useExportDraft(drive);
	const status = useUsbExportRun(drive).latest?.status;
	if (status === "pending" || status === "success" || !drive.writable) {
		return null;
	}
	return (
		<SearchField
			{...(className !== undefined && { className })}
			value={draft.query}
			onChange={(query) => change({ query })}
			placeholder="Search playlists and tags"
		/>
	);
}

// ---- a row's songs ---------------------------------------------------------------

/**
 * The songs of the row at `key` with what the export does to each, or just its songs while it is
 * not exported. Null while they are read.
 */
function useRowSongs(
	diff: UsbDiff | null,
	sources: ExportSources | null,
	selection: ExportSelection | null,
	key: RowKey,
) {
	const origin = sources && originOf(sources, key);
	const chosen = origin === null || (selection !== null && isChosen(selection, origin));
	const changes = diff !== null && chosen ? songGroups(diff, key) : null;
	const songs = useExportListSongs(changes === null ? origin : null, selection?.tagOnly ?? []);
	return { groups: changes ?? plainGroup(songs.data), error: songs.error };
}

const plainGroup = (songs: readonly SongRef[] | undefined): SongGroup[] | null =>
	songs === undefined ? null : [{ kind: "all", songs }];

interface RowSongs {
	row: LibraryRow | DriveRow;
	groups: readonly SongGroup[] | null;
}

/** `now`, or while its songs are read the last row whose songs were, so the pane never empties. */
function useLastRead(now: RowSongs): RowSongs {
	const last = useRef(now);
	const shown = now.groups === null && last.current.groups !== null ? last.current : now;
	useEffect(() => {
		last.current = shown;
	});
	return shown;
}

function SongsPane({
	x,
	sources,
	selection,
	row: focus,
}: {
	x: UsbExportTab;
	sources: ExportSources;
	selection: ExportSelection;
	row: LibraryRow | DriveRow;
}) {
	const read = useRowSongs(x.preview.diff, sources, selection, focus.key);
	const { row, groups } = useLastRead({ row: focus, groups: read.groups });
	const { error } = read;
	const shown = `${row.key}:${groups?.map((group) => group.kind).join() ?? ""}`;
	const swap = useSwapMotion(shown);
	return (
		<section
			aria-label={`Songs of ${rowPath(row)}`}
			className="@max-xl/main:hidden w-[42%] max-w-md shrink-0 overflow-y-auto overscroll-contain border-hairline border-l pb-6"
		>
			<div className="flex items-baseline gap-3 px-5 pt-3.5 pb-1">
				<h3
					className={cn(typeScale.groupTitle, "min-w-0 flex-1 truncate")}
					data-hint={rowPath(row)}
				>
					{row.label}
				</h3>
				<span className="shrink-0 text-muted-foreground text-xs tabular-nums">
					{plural(row.songs, "song")}
				</span>
			</div>
			{error && <ErrorLine className="px-5 py-2">{String(error)}</ErrorLine>}
			{groups && (
				<div key={shown} className={swap}>
					<ExportSongs groups={groups} />
				</div>
			)}
		</section>
	);
}

/** A row's songs as a page of their own, on a phone. */
export function ExportSongsPage({ drive, list }: { drive: UsbDrive; list: RowKey }) {
	const x = useUsbExport(drive);
	const { sources, selection } = x;
	const { diff } = x.preview;
	const { groups, error } = useRowSongs(diff, sources, selection, list);
	const row = useMemo(() => {
		if (!(sources && selection)) {
			return undefined;
		}
		// Found whatever is searched for or folded.
		const openTags = new Set(sources.tags.map((tag) => tag.name.toLowerCase()));
		const all = exportGroups({ sources, selection, diff, openTags, query: "" });
		return rowsOf(all).find((r) => r.key === list);
	}, [sources, selection, diff, list]);
	if (row === undefined && sources && diff) {
		return (
			<Page title="Songs" record="gear">
				<EmptyState kind="gone" title="This list is not exported any more" />
			</Page>
		);
	}
	return (
		<Screen
			header={
				<PageHeader
					title={row?.label ?? "Songs"}
					record="gear"
					meta={
						row && (
							<span className="flex gap-3 text-sm">
								<span className="text-muted-foreground">{plural(row.songs, "song")}</span>
								{row.effect && <EffectText effect={row.effect} />}
							</span>
						)
					}
				/>
			}
		>
			{error && <ErrorLine className={cn(PAGE_SIDES, "py-3")}>{String(error)}</ErrorLine>}
			{groups?.length === 0 && <EmptyLine>No songs</EmptyLine>}
			{groups && (
				<div className="pt-2">
					<ExportSongs groups={groups} />
				</div>
			)}
		</Screen>
	);
}

// ---- what it adds up to ----------------------------------------------------------

/** True once `waiting` has lasted a while. */
function useLate(waiting: boolean): boolean {
	const [late, setLate] = useState(false);
	useEffect(() => {
		if (!waiting) {
			setLate(false);
			return;
		}
		const timer = setTimeout(() => setLate(true), SLOW_PREVIEW_MS);
		return () => clearTimeout(timer);
	}, [waiting]);
	return late;
}

function ExportFooter({
	x,
	sources,
	selection,
}: {
	x: UsbExportTab;
	sources: ExportSources;
	selection: ExportSelection;
}) {
	const { drive, preview, run } = x;
	const { diff, settled } = preview;
	const working = !settled && preview.error === null;
	const late = useLate(working);
	const nothing = chosenCount(sources.lists, selection) === 0;
	const fits = diff === null || exportSpace(diff, drive.freeBytes).fits;
	const question = settled && diff ? exportQuestion(diff, selection.usbOutputs) : null;
	const button = {
		disabled: !settled || nothing || !fits,
		// Off at once, so nothing is written that the list does not show, but not dimmed by every tick.
		className: cn("press-squash", working && !(late || nothing) && fits && "disabled:opacity-100"),
		...tourTarget("usb-run"),
	};
	const start = () => run.start(selection);
	return (
		<FormFooter
			className="max-sm:flex-col max-sm:items-stretch"
			status={
				<SpaceMeter drive={drive} diff={diff} nothing={nothing} unread={preview.error !== null} />
			}
		>
			{(drive.hasLibrary || drive.hasOneLibrary) && (
				<ModeMenu
					mode={selection.usbMode}
					onMode={(usbMode) => x.choose({ ...selection, usbMode })}
				/>
			)}
			<ConfirmButton
				{...button}
				asks={question !== null}
				confirmLabel={question?.label}
				destructive
				consequence={question && <EffectList effects={question.effects} />}
				onConfirm={start}
			>
				Export
			</ConfirmButton>
		</FormFooter>
	);
}

/** The drive as a bar: what is on it, what this export adds, and the same in words. */
function SpaceMeter({
	drive,
	diff,
	nothing,
	unread,
}: {
	drive: UsbDrive;
	diff: UsbDiff | null;
	nothing: boolean;
	/** What the export changes could not be worked out; the page says why. */
	unread: boolean;
}) {
	const total = Math.max(drive.totalBytes, 1);
	const used = drive.totalBytes - drive.freeBytes;
	const space = diff && exportSpace(diff, drive.freeBytes);
	const fits = space?.fits ?? true;
	const share = (bytes: number) => `${Math.min(1, bytes / total)} 1`;
	return (
		<div className="space-y-1.5 pr-1">
			<div
				aria-hidden="true"
				className="relative h-1.5 overflow-hidden rounded-full bg-foreground/10"
			>
				{/* The whole bar after the export, with what is there now drawn over it. */}
				<div
					className={cn(
						"absolute inset-0 origin-left transition-[scale] motion-travel motion-reduce:transition-none",
						fits ? "bg-primary" : "bg-destructive",
					)}
					style={{ scale: share(used + (space?.adding ?? 0)) }}
				/>
				<div
					className="absolute inset-0 origin-left bg-[color-mix(in_oklab,var(--foreground)_45%,var(--background))]"
					style={{ scale: share(used) }}
				/>
			</div>
			<p className="flex flex-wrap gap-x-1.5 text-foreground text-sm">
				<span>{footerLine(diff, nothing, unread)}</span>
				{space &&
					(fits ? (
						<span className="text-muted-foreground">· {formatBytes(space.left)} left</span>
					) : (
						<span className="text-destructive">
							· {formatBytes(space.missing)} more than the drive has
						</span>
					))}
			</p>
		</div>
	);
}

function footerLine(diff: UsbDiff | null, nothing: boolean, unread: boolean): string {
	if (nothing) {
		return "Nothing chosen";
	}
	if (unread) {
		return "Could not read the drive";
	}
	return diff === null ? "Reading the drive…" : copyLine(diff);
}

const MODES: readonly {
	value: UsbMode;
	label: string;
	/** On the button, where the menu's words are too long. */
	short: string;
}[] = [
	{ value: "add", label: "Keep other playlists", short: "Keep other playlists" },
	{
		value: "replacePlaylists",
		label: "Remove other playlists, keep their songs",
		short: "Remove other playlists",
	},
	{
		value: "replaceAll",
		label: "Remove other playlists and songs",
		short: "Remove playlists and songs",
	},
];

const MODE_MENU = "The drive's other playlists";

/** What happens to the playlists that are only on the drive. */
function ModeMenu({ mode, onMode }: { mode: UsbMode; onMode: (mode: UsbMode) => void }) {
	const phone = usePhoneLayout();
	const short = MODES.find((m) => m.value === mode)?.short;
	if (phone) {
		return (
			<Button
				variant="outline"
				aria-label={`${MODE_MENU}: ${short}`}
				aria-haspopup="menu"
				className="min-w-0 flex-1 justify-between"
				onClick={() =>
					openPhoneMenu({
						kind: "entries",
						name: MODE_MENU,
						head: <SheetHead title={MODE_MENU} />,
						entries: MODES.map((m) => ({
							label: m.label,
							checked: m.value === mode,
							onSelect: () => onMode(m.value),
						})),
					})
				}
			>
				<span className="truncate">{short}</span>
				<ChevronDown />
			</Button>
		);
	}
	return (
		<MenuRoot>
			<MenuTrigger render={<Button variant="outline" aria-label={`${MODE_MENU}: ${short}`} />}>
				{short}
				<ChevronDown />
			</MenuTrigger>
			<MenuPopup
				side="top"
				align="end"
				sideOffset={6}
				className="card-surface w-80 p-1.5 outline-none"
			>
				<MenuRadioGroup value={mode} onValueChange={(v: string) => onMode(v as UsbMode)}>
					{MODES.map((m) => (
						<MenuRadioItem
							key={m.value}
							value={m.value}
							closeOnSelect
							className="flex cursor-default items-center gap-3 rounded-md px-2 py-2 text-sm outline-none data-[highlighted]:bg-muted"
						>
							<span className="min-w-0 flex-1">{m.label}</span>
							<MenuItemIndicator className="text-primary">
								<Check className="size-4" />
							</MenuItemIndicator>
						</MenuRadioItem>
					))}
				</MenuRadioGroup>
			</MenuPopup>
		</MenuRoot>
	);
}
