import { useMutationState } from "@tanstack/react-query";
import { CircleAlert, PanelRight, Undo2 } from "lucide-react";
import { type ReactNode, useContext } from "react";
import { createPortal } from "react-dom";
import { JobPills } from "#/components/job-pills.tsx";
import { type DetailView, StatusSlotContext, useDetail } from "#/context/detail-context.ts";
import { PaneContext } from "#/context/pane-context.ts";
import { usePlayer } from "#/context/player-context.ts";
import { useUndo } from "#/context/undo-context.ts";
import { useStatusArea } from "#/lib/active-pane.ts";
import { LIST_GROUP, useListMotion } from "#/lib/list-motion.ts";
import { SIDEBAR_TOGGLE_SLOT } from "#/lib/page-layout.ts";
import { keyLabel } from "#/lib/platform.ts";
import { SCAN_KEY, SYNC_KEY } from "#/lib/queries.ts";
import { tightenToFit } from "#/lib/tighten-to-fit.ts";
import { cn } from "#/lib/utils.ts";

/** Figures that carry their own unit (7h 52m), so no word follows them. */
const UNIT_FIGURES = new Set(["Duration"]);

/**
 * A figure in the status bar, in mono small capitals as "114 SONGS", named in full on hover.
 * Figures in a row are split by a dot (`StatusBarHost`).
 */
export function Stat({ label, value }: { label: string; value: number | string }) {
	const figure = typeof value === "number" ? value.toLocaleString() : value;
	const word = value === 1 && label.endsWith("s") ? label.slice(0, -1) : label;
	return (
		<span
			data-stat=""
			data-hint={label}
			className="text-right font-mono text-2xs uppercase tabular-nums tracking-figure"
		>
			<span className="sr-only">{label}: </span>
			<span className="text-foreground">{figure}</span>
			{!UNIT_FIGURES.has(label) && <span aria-hidden="true"> {word}</span>}
		</span>
	);
}

/**
 * Puts a view's figures in the window's status bar, while the area it is in (the page or the side
 * panel) is the one last clicked or focused.
 */
export function StatusBar({ children, leading }: { children: ReactNode; leading?: ReactNode }) {
	const slot = useContext(StatusSlotContext);
	const pane = useContext(PaneContext);
	const area = useStatusArea();
	if (!slot || pane !== area) {
		return null;
	}
	return createPortal(
		<>
			{leading}
			{children}
		</>,
		slot,
	);
}

/**
 * The last action as a pill that undoes it (also ⌘Z). Each new action pops it in with a short
 * glow, so a delete or move visibly lands somewhere that shows how to take it back.
 */
function UndoPill() {
	const { canUndo, label, undo, recorded } = useUndo();
	if (!canUndo || label === null) {
		return null;
	}
	return (
		// The bar moves this box and the pill in it pops, so neither motion takes over the other.
		<div className="flex min-w-0">
			<button
				key={recorded}
				type="button"
				onClick={() => void undo()}
				data-hint={`Undo ${label} (${keyLabel("⌘Z")})`}
				className="flex min-w-0 shrink animate-undo-arrive items-center gap-1.5 rounded-full bg-muted px-2.5 py-0.5 text-foreground outline-none transition-colors hover:bg-muted/70 focus-visible:ring-2 focus-visible:ring-ring/60 motion-reduce:animate-none [&_svg]:size-3.5 [&_svg]:shrink-0"
			>
				<Undo2 />
				<span className="truncate">Undo {label}</span>
				<kbd className="font-sans text-muted-foreground">{keyLabel("⌘Z")}</kbd>
			</button>
		</div>
	);
}

/** Error of the latest run of a mutation, or `null` when that run did not fail. */
function useLatestError(key: readonly string[]): string | null {
	const last = useMutationState({
		filters: { mutationKey: key },
		select: (m) => ({ status: m.state.status, error: String(m.state.error) }),
	}).at(-1);
	return last?.status === "error" ? last.error : null;
}

/** Scan and sync failures, so they show on every page. */
function StatusErrors() {
	const errors = [useLatestError(SCAN_KEY), useLatestError(SYNC_KEY)].filter(
		(e): e is string => e !== null,
	);
	return errors.map((e) => (
		<span key={e} className="flex min-w-0 items-center gap-1.5 text-destructive" data-hint={e}>
			<CircleAlert className="size-3.5 shrink-0" />
			<span className="truncate">{e}</span>
		</span>
	));
}

/**
 * The side panel's button, at the status bar's right end. Opening shows the playing song's
 * metadata, or when nothing is playing, whatever the panel showed last; pressed again, it closes
 * the panel.
 */
function PanelToggle() {
	const detail = useDetail();
	const { current, queue } = usePlayer();
	const open = detail.view !== null && detail.pinned;
	const next: DetailView | null = current
		? { kind: "song", trackId: current.id, list: queue.map((t) => t.id) }
		: (detail.view ?? detail.last);
	const label = open ? "Close the side panel" : "Open the side panel";
	const empty = !open && next === null;
	return (
		<button
			type="button"
			aria-label={label}
			aria-pressed={open}
			data-hint={empty ? "Play a song to open it in the side panel" : label}
			// Not `disabled`, which would hide the hint that says why.
			aria-disabled={empty}
			onClick={() => (open ? detail.close() : next && detail.openPinned(next))}
			className={cn(
				"-mr-1.5 grid size-6 shrink-0 place-items-center rounded-md outline-none transition-colors not-aria-disabled:hover:bg-muted not-aria-disabled:hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/60 aria-disabled:opacity-40 [&_svg]:size-3.5",
				open ? "text-primary" : "text-muted-foreground",
			)}
		>
			<PanelRight />
		</button>
	);
}

/**
 * The window's status bar. Left: the sidebar's button, undo, errors, notices, and the background
 * jobs' progress, each opening the jobs card. Notices the bar has no room for are cut down to
 * their icon and number (`StatusNotice`).
 * Right: whether edits are saved, the figures of the area last used, and the side panel's button.
 */
export function StatusBarHost({
	notices,
	setSlot,
	setSaveSlot,
}: {
	notices: ReactNode;
	setSlot: (el: HTMLElement | null) => void;
	setSaveSlot: (el: HTMLElement | null) => void;
}) {
	const listMotion = useListMotion();
	return (
		<footer
			ref={listMotion}
			className="flex h-9 shrink-0 items-center gap-4 overflow-hidden whitespace-nowrap bg-canvas px-4 text-muted-foreground text-xs"
		>
			<div {...LIST_GROUP} className="flex min-w-0 flex-1 items-center gap-4 overflow-hidden">
				<div
					ref={tightenToFit}
					{...LIST_GROUP}
					className="group/notices flex min-w-0 items-center gap-4"
				>
					{/* The sidebar puts its fold button here (`Sidebar`). */}
					<div id={SIDEBAR_TOGGLE_SLOT} className="contents" />
					<UndoPill />
					<StatusErrors />
					{notices}
				</div>
				<div {...LIST_GROUP} className="flex shrink-0 items-center gap-4">
					<JobPills />
				</div>
			</div>
			<div {...LIST_GROUP} className="flex shrink-0 items-center justify-end gap-4">
				<div
					ref={setSaveSlot}
					{...LIST_GROUP}
					className="flex min-w-0 items-center gap-3 empty:hidden"
				/>
				{/* A view's figures, split by a dot: 114 SONGS · 7H 52M. */}
				<div
					ref={setSlot}
					{...LIST_GROUP}
					className="flex min-w-0 items-center justify-end gap-2 [&>[data-stat]+[data-stat]]:before:mr-2 [&>[data-stat]+[data-stat]]:before:content-['·']"
				/>
				<PanelToggle />
			</div>
		</footer>
	);
}
