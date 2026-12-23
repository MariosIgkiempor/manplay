import { Check, ChevronRight } from "lucide-react";
import { type ReactNode, type Ref, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { FrameFooterSlot } from "#/components/form-frame.tsx";
import type { MenuSubmenu } from "#/components/menu.tsx";
import { BackButton } from "#/components/phone/phone-buttons.tsx";
import { PhoneSheet, useSheetPresence } from "#/components/phone/phone-sheet.tsx";
import { ModalKeys, popupContainer } from "#/components/ui/popup.tsx";
import { FrameFooterContext } from "#/context/frame-footer.ts";
import { MENU_SHEET_ATTRIBUTE } from "#/lib/action-anchor.ts";
import { DRAG_SCROLL } from "#/lib/drag-drop.ts";
import { PHONE_CONTROLS, ROWS } from "#/lib/page-layout.ts";
import type { SheetEntry } from "#/lib/phone-menu.ts";
import { SCREEN_SCROLLER_ATTRIBUTE } from "#/lib/phone-navigator.ts";
import { TOUR_KEEP_CLEAR, type TourTarget } from "#/lib/tutorial-script.ts";
import { useFootGlide } from "#/lib/use-foot-glide.ts";
import { cn } from "#/lib/utils.ts";

/**
 * A sheet at the foot of the screen, as tall as what it holds, over a dimmed app. Pulled down,
 * pressed outside, or Escape, it sinks away, still showing what it held.
 */
export function BottomSheet({
	open,
	label,
	onClose,
	onClosed,
	children,
}: {
	open: boolean;
	label: string;
	onClose: () => void;
	/** It has sunk out of sight. */
	onClosed?: () => void;
	children: ReactNode;
}) {
	const { drawn, gone } = useSheetPresence(open);
	const sheet = useRef<HTMLElement>(null);
	useFootGlide(sheet, open);
	const body = popupContainer();
	if (!(drawn && body)) {
		return null;
	}
	return createPortal(
		<div className="contents" {...{ [MENU_SHEET_ATTRIBUTE]: "" }}>
			{open && (
				<ModalKeys
					name={label}
					onKey={(e) => {
						if (e.key !== "Escape") {
							return false;
						}
						onClose();
						return true;
					}}
				/>
			)}
			<button
				type="button"
				aria-label="Close"
				tabIndex={-1}
				onClick={onClose}
				className={cn(
					"fixed inset-0 z-[60] bg-black/35 transition-opacity motion-leave",
					open ? "fade-in-0 animate-in duration-200" : "pointer-events-none opacity-0",
				)}
			/>
			<PhoneSheet
				open={open}
				label={label}
				sheetRef={sheet}
				onDismiss={onClose}
				onClosed={() => {
					gone();
					onClosed?.();
				}}
				className={cn(
					"top-auto z-[61] max-h-[88dvh] rounded-t-3xl bg-well pt-1 shadow-[0_-10px_30px_oklch(0_0_0/20%)]",
					// Ground below the window's foot, for a sheet still gliding down to a smaller height.
					"after:absolute after:inset-x-0 after:top-full after:h-dvh after:bg-well",
				)}
			>
				<div
					{...{ [SCREEN_SCROLLER_ATTRIBUTE]: "" }}
					{...DRAG_SCROLL}
					{...TOUR_KEEP_CLEAR}
					className="min-h-0 flex-1 overflow-y-auto overscroll-contain pt-2.5 pb-[calc(env(safe-area-inset-bottom)+0.75rem)]"
				>
					{children}
				</div>
			</PhoneSheet>
		</div>,
		body,
	);
}

/**
 * A form or a picker in a bottom sheet: its name on top, and its `FormFooter`, when it has one,
 * held at the foot while the rest scrolls.
 */
export function FormSheet({
	open,
	title,
	onClose,
	onClosed,
	children,
}: {
	open: boolean;
	title: string;
	onClose: () => void;
	/** It has sunk out of sight. */
	onClosed?: () => void;
	children: ReactNode;
}) {
	const [footer, setFooter] = useState<HTMLElement | null>(null);
	return (
		<BottomSheet
			open={open}
			label={title}
			onClose={onClose}
			{...(onClosed === undefined ? {} : { onClosed })}
		>
			<SheetHead title={title} />
			<div className={cn("px-5 pt-4", PHONE_CONTROLS)}>
				<FrameFooterContext.Provider value={footer}>{children}</FrameFooterContext.Provider>
			</div>
			<FrameFooterSlot
				onSlot={setFooter}
				// Held at the sheet's own edge: `bottom-0` stops short of it by the scroller's padding.
				className="sticky -bottom-[calc(env(safe-area-inset-bottom)+0.75rem)] z-30 mt-4 -mb-[calc(env(safe-area-inset-bottom)+0.75rem)] border-hairline border-t bg-well px-3 pt-1 pb-[calc(env(safe-area-inset-bottom)+0.75rem)]"
			/>
		</BottomSheet>
	);
}

/** The band that parts one block of a sheet's rows from the one above it. */
export const SHEET_BLOCK =
	"border-hairline border-t-8 border-t-foreground/[0.035] first:border-t-0";

/** A row of a sheet, as tall as a finger needs. With `checked` it is an on/off choice. */
export function SheetRow({
	icon,
	label,
	detail,
	trailing,
	checked,
	destructive = false,
	disabled = false,
	tour,
	onPress,
	ref,
}: {
	ref?: Ref<HTMLButtonElement> | undefined;
	icon?: ReactNode;
	label: string;
	/** A quiet line under it, e.g. why it is off. */
	detail?: string | undefined;
	trailing?: ReactNode;
	checked?: boolean | undefined;
	destructive?: boolean | undefined;
	disabled?: boolean | undefined;
	/** The tutorial's name for this row, to light it up. */
	tour?: TourTarget | undefined;
	onPress: () => void;
}) {
	return (
		<button
			ref={ref}
			type="button"
			data-tour={tour}
			aria-pressed={checked}
			disabled={disabled}
			onClick={onPress}
			className={cn(
				"flex min-h-12 w-full items-center gap-3.5 px-5 py-2.5 text-left text-md outline-none active:bg-muted/50 focus-visible:bg-muted/50 disabled:opacity-50 [&_svg]:size-5 [&_svg]:shrink-0",
				destructive && "text-destructive",
			)}
		>
			{icon && <span className={cn(!destructive && "text-muted-foreground")}>{icon}</span>}
			<span className="min-w-0 flex-1">
				<span className="line-clamp-2">{label}</span>
				{detail && <span className="block text-muted-foreground text-xs">{detail}</span>}
			</span>
			{checked && <Check aria-hidden="true" className="text-primary" />}
			{trailing}
		</button>
	);
}

type Shown = Exclude<SheetEntry, "separator" | false | null | undefined>;

/** What a row says under its label: its own line, else why it is off. */
function detailOf(entry: Exclude<Shown, MenuSubmenu>): string | undefined {
	if ("detail" in entry && entry.detail !== undefined) {
		return entry.detail;
	}
	return "hint" in entry && entry.disabled ? entry.hint : undefined;
}

/** Menu entries in blocks, a block for each run between separators. */
function blocksOf(entries: readonly SheetEntry[]): Shown[][] {
	const blocks: Shown[][] = [[]];
	for (const entry of entries) {
		if (entry === "separator") {
			blocks.push([]);
		} else if (entry) {
			blocks.at(-1)?.push(entry);
		}
	}
	return blocks.filter((b) => b.length > 0);
}

/** A menu's entries as a sheet's rows; a row with more rows under it opens them in the sheet. */
export function EntryRows({
	entries,
	onPicked,
	onSubmenu,
}: {
	entries: readonly SheetEntry[];
	/** A row was picked: the sheet closes before the row does what it does. */
	onPicked: () => void;
	onSubmenu: (entry: MenuSubmenu) => void;
}) {
	return blocksOf(entries).map((block) => (
		<div key={block.map((e) => e.label).join("|")} className={cn(ROWS, SHEET_BLOCK)}>
			{block.map((entry) =>
				"items" in entry ? (
					<SheetRow
						key={entry.label}
						icon={entry.icon}
						label={entry.label}
						disabled={entry.disabled}
						trailing={<ChevronRight className="text-muted-foreground/60" />}
						onPress={() => onSubmenu(entry)}
					/>
				) : (
					<SheetRow
						key={entry.label}
						icon={entry.icon}
						label={entry.label}
						detail={detailOf(entry)}
						checked={"checked" in entry ? entry.checked : undefined}
						destructive={entry.destructive}
						disabled={entry.disabled}
						tour={"tour" in entry ? entry.tour : undefined}
						onPress={() => {
							onPicked();
							entry.onSelect();
						}}
					/>
				),
			)}
		</div>
	));
}

/** A page of a sheet opened from one of its rows: its name, and the way back. */
export function PushedHead({ title, onBack }: { title: string; onBack: () => void }) {
	return (
		<div className="flex items-center gap-2 px-3 pb-2">
			<BackButton onPress={onBack} />
			<h3 className="min-w-0 flex-1 truncate pr-16 text-center font-semibold text-md">{title}</h3>
		</div>
	);
}

/** What a sheet is about, at its top: its picture, its name and a line of facts. */
export function SheetHead({
	art,
	title,
	children,
}: {
	art?: ReactNode;
	title: string;
	children?: ReactNode;
}) {
	return (
		<div className="flex items-center gap-3 border-hairline border-b px-5 pb-3.5">
			{art}
			<div className="min-w-0">
				<p className="line-clamp-2 font-semibold text-[1.0625rem] leading-tight">{title}</p>
				{children && (
					<div className="mt-0.5 flex min-w-0 items-center gap-1.5 text-muted-foreground text-sm">
						{children}
					</div>
				)}
			</div>
		</div>
	);
}

/** One level of entries, and those of the row pressed pushed in over them. */
export function EntryPages({
	head,
	entries,
	onPicked,
}: {
	head?: ReactNode;
	entries: readonly SheetEntry[];
	onPicked: () => void;
}) {
	const [path, setPath] = useState<readonly MenuSubmenu[]>([]);
	const pushed = path.at(-1);
	return (
		<>
			{pushed ? (
				<PushedHead title={pushed.label} onBack={() => setPath(path.slice(0, -1))} />
			) : (
				head
			)}
			<EntryRows
				entries={pushed?.items ?? entries}
				onPicked={onPicked}
				onSubmenu={(entry) => setPath([...path, entry])}
			/>
		</>
	);
}
