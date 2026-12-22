import { Link, type LinkProps } from "@tanstack/react-router";
import { ChevronRight } from "lucide-react";
import { type KeyboardEvent, type ReactNode, useEffect, useRef } from "react";
import { Change } from "#/components/change.tsx";
import { SubtagsButton } from "#/components/subtags-toggle.tsx";
import { TagName, TagTreeName } from "#/components/tag-icon.tsx";
import type { ExportSelection } from "#/lib/api.ts";
import {
	type DriveRow,
	type ExportGroups,
	type LibraryGroup,
	type LibraryRow,
	type RowEffect,
	type RowKey,
	rowPath,
	withRow,
	withRows,
} from "#/lib/export-rows.ts";
import { withExportTagReach } from "#/lib/export-selection.ts";
import { formatBytes } from "#/lib/format.ts";
import { LIST_GROUP, useListMotion } from "#/lib/list-motion.ts";
import { OPS, type Op } from "#/lib/ops.ts";
import { ROW_CHOSEN, ROW_HOVER, ROW_RULE, ROWS } from "#/lib/page-layout.ts";
import type { TagCheck } from "#/lib/rekordbox-selection.ts";
import { tourTarget } from "#/lib/tutorial-script.ts";
import { typeScale } from "#/lib/type-scale.ts";
import { usePhoneLayout } from "#/lib/use-phone-layout.ts";
import { shortcutFor } from "#/lib/use-shortcuts.ts";
import { cn } from "#/lib/utils.ts";

/** What a list does with its rows, the same on a computer and a phone. */
interface ListActions {
	selection: ExportSelection;
	onChoose: (next: ExportSelection) => void;
	openTags: ReadonlySet<string>;
	onOpenTags: (open: ReadonlySet<string>) => void;
}

interface ExportListProps extends ListActions {
	groups: ExportGroups;
	/**
	 * What only a drive's export has: what becomes of each row, its size, and its songs, shown
	 * beside the list for the row in focus or, on a phone, on the page a row opens. Without it a
	 * press on a row ticks it.
	 */
	songs?: SongsView;
	className?: string | undefined;
}

export interface SongsView {
	focus: RowKey | null;
	onFocus: (key: RowKey) => void;
	/** The page of a row's songs, on a phone. */
	pageOf: (key: RowKey) => Pick<LinkProps, "to" | "search">;
}

/**
 * What an export takes, in one list: playlists, smart playlists and tags to tick, then what only
 * the drive has. The figures line up in columns down every group.
 */
export function ExportList({ groups, className, songs, ...actions }: ExportListProps) {
	const moveRows = useListMotion();
	const phone = usePhoneLayout();
	const Rows = phone ? PhoneRows : TreeRows;
	return (
		<div
			ref={moveRows}
			className={className}
			{...(!phone && {
				role: "tree",
				"aria-label": "What to export",
				"aria-multiselectable": true,
				onKeyDown: (e) => moveWithKeys(e),
			})}
		>
			{groups.library.map((group) => (
				<section key={group.key} aria-label={group.title} data-group="" {...LIST_GROUP}>
					<GroupHead title={group.title}>
						<GroupChoice group={group} {...actions} />
					</GroupHead>
					<Rows rows={group.rows} actions={actions} songs={songs} />
				</section>
			))}
			{groups.drive.length > 0 && (
				<section key="drive" aria-label="Only on the drive" data-group="" {...LIST_GROUP}>
					<GroupHead title="Only on the drive" />
					<Rows rows={groups.drive} actions={actions} songs={songs} />
				</section>
			)}
		</div>
	);
}

function GroupHead({ title, children }: { title: string; children?: ReactNode }) {
	return (
		<div className="flex items-baseline gap-3 px-5 pt-4 pb-1 max-sm:px-8 max-sm:pt-5 max-sm:pb-2">
			<h3 className={cn(typeScale.label, "min-w-0 flex-1 truncate")}>{title}</h3>
			{children}
		</div>
	);
}

function GroupChoice({
	group,
	selection,
	onChoose,
}: Pick<ListActions, "selection" | "onChoose"> & { group: LibraryGroup }) {
	const choose = (on: boolean) => onChoose(withRows(selection, group.rows, on));
	const button = (label: string, on: boolean) => (
		<button
			type="button"
			tabIndex={-1}
			aria-label={`${label} ${group.title.toLowerCase()}`}
			onClick={() => choose(on)}
			// On a phone as tall as the line it is on, which ends where the first row starts.
			className="rounded text-muted-foreground text-xs hover:text-foreground focus-visible:outline-2 max-sm:-mt-5 max-sm:-mb-2 max-sm:min-w-11 max-sm:pt-5 max-sm:pb-2 max-sm:text-right"
		>
			{label}
		</button>
	);
	return (
		<>
			{group.rows.some((row) => row.check !== "on") && button("Select all", true)}
			{group.rows.some((row) => row.check !== "off") && button("Clear", false)}
		</>
	);
}

// ---- what a row says -------------------------------------------------------------

/** What an export does to a row: the op it is, in the export's own words. */
const EFFECT: Record<RowEffect["kind"], { op: Op; text: string; hint?: string }> = {
	new: { op: "add", text: "New" },
	changed: { op: "change", text: "New order" },
	moved: { op: "move", text: "Moved" },
	upToDate: { op: "skip", text: "Up to date" },
	notWritten: { op: "wait", text: "Left out", hint: "The other one with this name is written" },
	stays: { op: "skip", text: "Stays" },
	removed: { op: "remove", text: "Removed" },
	deleted: { op: "remove", text: "Deleted" },
};

/** What an export does to a row: in a word, or the songs that come and go. */
export function EffectText({ effect }: { effect: RowEffect }) {
	if (effect.kind === "changed" && effect.added + effect.takenOut > 0) {
		return (
			<span className="inline-flex gap-1.5">
				<Change.Count op="add" n={effect.added} />
				<Change.Count op="remove" n={effect.takenOut} />
			</span>
		);
	}
	const { op, text, hint } = EFFECT[effect.kind];
	return (
		<span className={OPS[op].text} data-hint={hint}>
			{text}
		</span>
	);
}

const CLASH: Record<NonNullable<LibraryRow["clashes"]>, string> = {
	playlist: "Same name as a chosen playlist",
	smart: "Same name as a chosen smart playlist",
	computed: "Same name as a chosen smart playlist",
	tag: "Same name as a chosen tag",
};

const isLibraryRow = (row: LibraryRow | DriveRow): row is LibraryRow => "origin" in row;

/** A row's name, with the folders it is in and what is wrong with the name. */
function RowName({ row, className }: { row: LibraryRow | DriveRow; className?: string }) {
	const clash = isLibraryRow(row) && row.clashes !== null ? CLASH[row.clashes] : null;
	const quiet = isLibraryRow(row) ? !row.chosen : row.effect.kind !== "stays";
	return (
		<span className={cn("min-w-0", className)}>
			<span className={cn("flex min-w-0 flex-wrap", quiet && "text-muted-foreground")}>
				{row.folders.length > 0 && (
					// Where there is no room for both on one line, the name gets a line of its own.
					<span className="flex min-w-0 max-w-full text-muted-foreground">
						<span className="truncate">{row.folders.join(" › ")}</span>
						<span className="shrink-0 whitespace-pre"> › </span>
					</span>
				)}
				<RowLabel row={row} />
			</span>
			{clash && <span className="block truncate text-warning text-xs">{clash}</span>}
		</span>
	);
}

/**
 * A row's own name: a tag as tags are named, by its last level under its parent's row; anything
 * else in words.
 */
function RowLabel({ row }: { row: LibraryRow | DriveRow }) {
	if (!isLibraryRow(row) || row.origin.kind !== "tag") {
		return <span className="truncate">{row.label}</span>;
	}
	return row.depth > 0 ? (
		<TagTreeName name={row.origin.name} section="pickers" />
	) : (
		<TagName name={row.origin.name} section="pickers" />
	);
}

/** What the tutorial lights to have a playlist ticked: the box, or on a phone all that ticks it. */
const tourOfTick = (row: LibraryRow) =>
	row.origin.kind === "playlist" ? tourTarget("usb-playlist") : {};

function RowCheckbox({
	row,
	onTick,
	inTree,
}: {
	row: LibraryRow;
	onTick: (on: boolean) => void;
	/** The row itself takes the keys, so the box is not a stop of its own. */
	inTree: boolean;
}) {
	const box = useRef<HTMLInputElement>(null);
	useEffect(() => {
		if (box.current) {
			box.current.indeterminate = row.check === "some";
		}
	}, [row.check]);
	return (
		<input
			ref={box}
			type="checkbox"
			tabIndex={inTree ? -1 : 0}
			aria-label={`Export ${rowPath(row)}`}
			checked={row.check === "on"}
			onChange={(e) => onTick(e.target.checked)}
			className="size-4 accent-primary max-sm:size-5"
			{...(inTree ? tourOfTick(row) : {})}
		/>
	);
}

function FoldButton({ row, onFold }: { row: LibraryRow; onFold: () => void }) {
	return (
		<button
			type="button"
			tabIndex={-1}
			aria-label={`${row.open ? "Collapse" : "Expand"} ${row.label}`}
			aria-expanded={row.open ?? false}
			onClick={(e) => {
				e.stopPropagation();
				onFold();
			}}
			className="grid place-items-center rounded text-muted-foreground hover:text-foreground"
		>
			<ChevronRight
				className={cn(
					"size-4 transition-transform motion-reduce:transition-none",
					row.open && "rotate-90",
				)}
			/>
		</button>
	);
}

/** What can be done to a library row, whichever way it is drawn. */
function rowActions(row: LibraryRow, actions: ListActions) {
	const { selection, onChoose, openTags, onOpenTags } = actions;
	const { origin } = row;
	return {
		tick: (on: boolean) => onChoose(withRow(selection, row, on)),
		toggle: () => onChoose(withRow(selection, row, row.check !== "on")),
		fold: () => {
			const next = new Set(openTags);
			const key = row.node?.name.toLowerCase() ?? "";
			if (!next.delete(key)) {
				next.add(key);
			}
			onOpenTags(next);
		},
		subtags: origin.kind === "tag" && row.reach !== null && (
			<SubtagsButton
				tag={origin.name}
				reach={row.reach}
				onChange={(reach) => onChoose(withExportTagReach(selection, origin.name, reach))}
				className="max-sm:p-2.5 max-sm:[&_svg]:size-4"
			/>
		),
	};
}

interface RowsProps {
	rows: readonly (LibraryRow | DriveRow)[];
	actions: ListActions;
	songs: SongsView | undefined;
}

// ---- a computer's rows -----------------------------------------------------------

/** Box, name, effect, songs, size; only a drive's export has an effect and a size. */
const COLUMNS = {
	drive:
		"grid-cols-[1rem_minmax(0,1fr)_4.5rem_2.5rem_4.25rem] @3xl/main:grid-cols-[1rem_minmax(0,1fr)_5.5rem_3rem_5rem]",
	plain: "grid-cols-[1rem_minmax(0,1fr)_3rem]",
} as const;

const ROW_ITEM = "[role=treeitem]";

/** A tag's checkbox steps in under its parent's name. */
const INDENT_REM = 1.25;

/** On a phone the chevron is after the checkbox, as wide as a finger, so a child clears that too. */
const PHONE_INDENT_REM = 2.75;

const indentOf = (row: LibraryRow | DriveRow, rem: number) =>
	isLibraryRow(row) ? { paddingLeft: `${row.depth * rem}rem` } : undefined;

function TreeRows({ rows, actions, songs }: RowsProps) {
	return rows.map((row) => <TreeRow key={row.key} row={row} actions={actions} songs={songs} />);
}

const ARIA_CHECKED: Record<TagCheck, boolean | "mixed"> = { on: true, off: false, some: "mixed" };

function TreeRow({
	row,
	actions,
	songs,
}: Omit<RowsProps, "rows"> & { row: LibraryRow | DriveRow }) {
	const library = isLibraryRow(row) ? row : null;
	const act = library && rowActions(library, actions);
	const focused = songs?.focus === row.key;
	return (
		<div
			role="treeitem"
			{...treeItemState(library)}
			aria-selected={focused}
			tabIndex={focused || songs === undefined ? 0 : -1}
			data-row={row.key}
			onFocus={() => songs?.onFocus(row.key)}
			onClick={() => songs === undefined && act?.toggle()}
			onKeyDown={(e) => act && library && actWithKeys(e, library, act)}
			className={cn(
				"group relative grid min-h-9 cursor-default items-center gap-x-2.5 px-5 py-1.5 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring/60 focus-visible:ring-inset",
				songs ? COLUMNS.drive : COLUMNS.plain,
				focused ? cn(ROW_CHOSEN, ROW_RULE) : ROW_HOVER,
			)}
		>
			{library && act ? <TreeRowBox row={library} act={act} /> : <span />}
			<span className="flex min-w-0 items-center gap-1" style={indentOf(row, INDENT_REM)}>
				<RowName row={row} />
				{act?.subtags}
			</span>
			{songs && <span className="text-xs">{row.effect && <EffectText effect={row.effect} />}</span>}
			<span className="text-right text-muted-foreground text-xs tabular-nums">
				{row.songs.toLocaleString()}
			</span>
			{songs && <RowSize row={row} />}
		</div>
	);
}

const treeItemState = (row: LibraryRow | null) =>
	row === null
		? { "aria-level": 1 }
		: {
				"aria-level": row.depth + 1,
				"aria-checked": ARIA_CHECKED[row.check],
				"aria-expanded": row.open ?? undefined,
			};

/** A tag's chevron and checkbox. */
function TreeRowBox({ row, act }: { row: LibraryRow; act: ReturnType<typeof rowActions> }) {
	return (
		// A press on the box only ticks: the row's own press would undo it. Hidden, as the row itself
		// says whether it is ticked and open, and takes the keys for both.
		// biome-ignore lint/a11y/noStaticElementInteractions: holds the box
		// biome-ignore lint/a11y/useKeyWithClickEvents: the row takes the keys
		<span aria-hidden="true" className="contents" onClick={(e) => e.stopPropagation()}>
			<span className="relative grid" style={{ left: `${row.depth * INDENT_REM}rem` }}>
				{row.open !== null && (
					<span className="absolute inset-y-0 -left-4.5 grid">
						<FoldButton row={row} onFold={act.fold} />
					</span>
				)}
				<RowCheckbox row={row} onTick={act.tick} inTree />
			</span>
		</span>
	);
}

/** How much the row copies; quiet while nothing of it is. */
function RowSize({ row }: { row: LibraryRow | DriveRow }) {
	const copies = isLibraryRow(row) && row.effect !== null && row.bytes > 0;
	return (
		<span
			className={cn(
				"whitespace-nowrap text-right text-xs tabular-nums",
				copies ? "text-foreground" : "text-muted-foreground",
			)}
		>
			{row.bytes === 0 ? "–" : formatBytes(row.bytes)}
		</span>
	);
}

/** The lists' select key (X) ticks a row; Left and Right fold a tag. */
function actWithKeys(
	e: KeyboardEvent,
	row: LibraryRow,
	act: Pick<ReturnType<typeof rowActions>, "toggle" | "fold">,
) {
	if (shortcutFor(e.nativeEvent, "list")?.id === "listSelect") {
		e.preventDefault();
		act.toggle();
	} else if (
		(e.key === "ArrowRight" && row.open === false) ||
		(e.key === "ArrowLeft" && row.open)
	) {
		e.preventDefault();
		act.fold();
	}
}

/** Up, Down, Home and End move from row to row across the groups. */
function moveWithKeys(e: KeyboardEvent<HTMLElement>) {
	const rows = [...e.currentTarget.querySelectorAll<HTMLElement>(ROW_ITEM)];
	const at = rows.findIndex((row) => row.contains(document.activeElement));
	const to: Partial<Record<string, number>> = {
		ArrowUp: Math.max(0, at - 1),
		ArrowDown: at + 1,
		Home: 0,
		End: rows.length - 1,
	};
	const target = to[e.key];
	if (target === undefined || e.metaKey || e.ctrlKey || e.altKey) {
		return;
	}
	e.preventDefault();
	rows[target]?.focus();
	rows[target]?.scrollIntoView({ block: "nearest" });
}

// ---- a phone's rows --------------------------------------------------------------

function PhoneRows({ rows, actions, songs }: RowsProps) {
	return (
		<div
			{...LIST_GROUP}
			className={cn(ROWS, "mx-4 overflow-hidden rounded-xl border border-hairline bg-well")}
		>
			{rows.map((row) => (
				<PhoneRow key={row.key} row={row} actions={actions} songs={songs} />
			))}
		</div>
	);
}

/** Ticked at its box; the rest of the row opens its songs. */
function PhoneRow({
	row,
	actions,
	songs,
}: Omit<RowsProps, "rows"> & { row: LibraryRow | DriveRow }) {
	const library = isLibraryRow(row) ? row : null;
	const act = library && rowActions(library, actions);
	const figures = (
		<>
			{row.effect && songs && (
				<span className="shrink-0 text-xs">
					<EffectText effect={row.effect} />
				</span>
			)}
			<span className="min-w-7 shrink-0 text-right text-muted-foreground text-sm tabular-nums">
				{row.songs.toLocaleString()}
			</span>
		</>
	);
	const body = "flex min-h-12 min-w-0 flex-1 items-center gap-2.5 py-1.5 pr-3 text-left text-md";
	return (
		<div className="flex items-stretch" style={indentOf(row, PHONE_INDENT_REM)}>
			{library && act ? (
				// The whole start of the row ticks it, as wide as a finger.
				// biome-ignore lint/a11y/noLabelWithoutControl: RowCheckbox is the control
				<label className="grid w-11 shrink-0 place-items-center" {...tourOfTick(library)}>
					<RowCheckbox row={library} onTick={act.tick} inTree={false} />
				</label>
			) : (
				<span className="w-4 shrink-0" />
			)}
			{library && act && library.open !== null && (
				<span className="grid w-11 shrink-0">
					<FoldButton row={library} onFold={act.fold} />
				</span>
			)}
			{songs ? (
				<Link {...songs.pageOf(row.key)} className={cn(body, "active:bg-muted/50")}>
					<RowName row={row} className="flex-1" />
					{figures}
					<ChevronRight className="-ml-1 size-4 shrink-0 text-muted-foreground/60" />
				</Link>
			) : (
				<button type="button" onClick={act?.toggle} className={cn(body, "active:bg-muted/50")}>
					<RowName row={row} className="flex-1" />
					{figures}
				</button>
			)}
			{act?.subtags && (
				<span className="grid min-w-11 shrink-0 place-items-center">{act.subtags}</span>
			)}
		</div>
	);
}
