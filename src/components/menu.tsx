import {
	MenuCheckboxItem,
	MenuContextTrigger,
	MenuItem,
	MenuItemIndicator,
	MenuSeparator as MenuSeparatorPart,
	MenuSub,
	MenuSubTrigger,
} from "@ui-sdk/react/menu";
import { Check, ChevronRight } from "lucide-react";
import type { ReactElement, ReactNode } from "react";
import { SheetHead } from "#/components/phone/bottom-sheet.tsx";
import { ContextMenuPopup, MenuRoot, SubmenuPopup } from "#/components/ui/popup.tsx";
import { menuItem, popup, submenuTrigger } from "#/lib/menu-styles.ts";
import { openHeldMenu } from "#/lib/phone-menu.ts";
import { keyLabel } from "#/lib/platform.ts";
import type { TourTarget } from "#/lib/tutorial-script.ts";
import { usePhoneLayout } from "#/lib/use-phone-layout.ts";
import { cn } from "#/lib/utils.ts";

export interface MenuAction {
	label: string;
	icon?: ReactNode;
	/** One that asks first says whether it went ahead. */
	onSelect: (() => void) | (() => Promise<boolean>);
	/** Shown faintly on the right, e.g. "F2". */
	shortcut?: string;
	destructive?: boolean;
	disabled?: boolean;
	/** Given for an on/off option, which shows a tick while it is on. */
	checked?: boolean;
	/** Hover text, e.g. why it is disabled. */
	hint?: string;
	/** The tutorial's name for this row, to light it up. */
	tour?: TourTarget;
}

/** A row that opens more rows, e.g. "Move to". */
export interface MenuSubmenu {
	label: string;
	icon?: ReactNode;
	items: readonly MenuEntry[];
	disabled?: boolean;
}

/** A menu row, a line between groups, or nothing (so callers can write `cond && {...}`). */
export type MenuEntry = MenuAction | MenuSubmenu | "separator" | false | null | undefined;

type Shown = MenuAction | MenuSubmenu | "separator";

/** An on/off option of a menu, ticked while it is on. */
export function MenuCheckRow({
	item,
}: {
	item: Pick<MenuAction, "label" | "hint" | "disabled" | "onSelect"> & { checked: boolean };
}) {
	return (
		<MenuCheckboxItem
			value={item.label}
			data-hint={item.hint}
			disabled={item.disabled ?? false}
			checked={item.checked}
			onCheckedChange={() => void item.onSelect()}
			className={menuItem}
		>
			<MenuItemIndicator keepMounted className="data-[unchecked]:invisible">
				<Check />
			</MenuItemIndicator>
			{item.label}
		</MenuCheckboxItem>
	);
}

function Submenu({ entry }: { entry: MenuSubmenu }) {
	return (
		<MenuSub>
			<MenuSubTrigger className={cn(submenuTrigger, "w-full")} disabled={entry.disabled ?? false}>
				{entry.icon}
				{entry.label}
				<ChevronRight className="ml-auto text-muted-foreground" />
			</MenuSubTrigger>
			<SubmenuPopup className={cn(popup, "max-h-80 overflow-y-auto")}>
				<MenuItems items={entry.items} />
			</SubmenuPopup>
		</MenuSub>
	);
}

/** What the menu acts on, above its items. */
export function MenuLabel({ children }: { children: ReactNode }) {
	return (
		<div className="max-w-64 truncate px-2 py-1 text-muted-foreground text-xs">{children}</div>
	);
}

export function MenuSeparator() {
	return <MenuSeparatorPart className="-mx-1 my-1 h-px bg-border" />;
}

function ActionRow({ item }: { item: MenuAction }) {
	if (item.checked !== undefined) {
		return <MenuCheckRow item={{ ...item, checked: item.checked }} />;
	}
	return (
		<MenuItem
			className={cn(menuItem, item.destructive && "text-destructive")}
			disabled={item.disabled ?? false}
			data-hint={item.hint}
			data-tour={item.tour}
			onSelect={() => {
				// An action that returns a promise (one that asks first) would hold the menu open
				// over its own question until answered; the menu closes as soon as it is picked.
				void item.onSelect();
			}}
		>
			{item.icon}
			{item.label}
			{item.shortcut && (
				<span className="pointer-coarse:hidden ml-auto pl-4 text-muted-foreground text-xs">
					{keyLabel(item.shortcut)}
				</span>
			)}
		</MenuItem>
	);
}

export function MenuItems({ items }: { items: readonly MenuEntry[] }) {
	const shown = items.filter((i): i is Shown => Boolean(i));
	return shown.map((item, n) => {
		if (item === "separator") {
			// Leading, trailing and doubled lines would only add noise.
			const prev = shown[n - 1];
			const next = shown[n + 1];
			return prev && prev !== "separator" && next && next !== "separator" ? (
				// biome-ignore lint/suspicious/noArrayIndexKey: separators have no identity of their own
				<MenuSeparator key={`sep-${n}`} />
			) : null;
		}
		if ("items" in item) {
			return <Submenu key={item.label} entry={item} />;
		}
		return <ActionRow key={item.label} item={item} />;
	});
}

/** Right-click `children` for `items`; on a phone, hold them, and the items rise in a sheet. */
export function RowMenu({
	label,
	items,
	children,
	className,
	render,
	sheetHead,
}: {
	label?: string;
	items: readonly MenuEntry[];
	children: ReactNode;
	className?: string;
	/** The element the trigger renders as instead of a `div`, e.g. a `<tr />` in a table. */
	render?: ReactElement;
	/** Heads the phone's sheet in place of `label`: what the items act on, with its picture. */
	sheetHead?: ReactNode;
}) {
	const phone = usePhoneLayout();
	return (
		<MenuRoot
			{...(phone
				? {
						open: false,
						onOpenChange: (next, details) => {
							if (next && items.some(Boolean)) {
								openHeldMenu(
									{
										kind: "entries",
										name: label ?? "Actions",
										head: sheetHead ?? (label && <SheetHead title={label} />),
										entries: items,
									},
									details,
								);
							}
						},
					}
				: {})}
		>
			<MenuContextTrigger
				{...(className === undefined ? {} : { className })}
				{...(render === undefined ? {} : { render })}
			>
				{children}
			</MenuContextTrigger>
			{/* Focus stays where the chosen item put it, e.g. in a rename field it opened. */}
			<ContextMenuPopup className={popup} finalFocus="none">
				{label && <MenuLabel>{label}</MenuLabel>}
				<MenuItems items={items} />
			</ContextMenuPopup>
		</MenuRoot>
	);
}
