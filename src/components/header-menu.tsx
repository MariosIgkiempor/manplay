import { MenuTrigger } from "@ui-sdk/react/menu";
import { Ellipsis } from "lucide-react";
import type { ReactNode } from "react";
import { MenuItems } from "#/components/menu.tsx";
import { Button } from "#/components/ui/button.tsx";
import { MenuPopup, MenuRoot } from "#/components/ui/popup.tsx";
import { popup } from "#/lib/menu-styles.ts";
import { openPhoneMenu, type SheetEntry } from "#/lib/phone-menu.ts";
import { usePhoneLayout } from "#/lib/use-phone-layout.ts";

/** One row of a header's `⋯` menu. With `checked` it is an on/off option. */
export interface HeaderMenuItem {
	label: string;
	icon?: ReactNode;
	onSelect: () => void;
	destructive?: boolean;
	disabled?: boolean;
	checked?: boolean;
	/** Hover text, e.g. why it is disabled. */
	hint?: string;
	/** A quiet line under it in a phone's sheet, where there is no pointer to ask for more. */
	detail?: string | undefined;
	/** Its word as a button in a phone's bar, in place of a menu of nothing else. */
	alone?: string;
}

/** A row, a line between groups, or nothing (so callers can write `cond && {...}`). */
export type HeaderMenuEntry = HeaderMenuItem | "separator" | false | null | undefined;

type ShownEntry = Exclude<SheetEntry, false | null | undefined>;

/** A list's menu on its own page, where Play, the menu's first row, is the header's button. */
export const withoutPlay = <E extends SheetEntry>([, ...rest]: readonly E[]): E[] => rest;

/** The entries to draw: a line only between two groups of rows. */
export function shownEntries(entries: readonly SheetEntry[]): ShownEntry[] {
	const out: ShownEntry[] = [];
	for (const e of entries) {
		if (e === "separator") {
			if (out.length > 0 && out.at(-1) !== "separator") {
				out.push(e);
			}
		} else if (e) {
			out.push(e);
		}
	}
	if (out.at(-1) === "separator") {
		out.pop();
	}
	return out;
}

/**
 * The `⋯` button at the end of a page header's buttons: everything but the page's main action.
 * Renders nothing when no entry is shown. On a phone the rows rise in the menu sheet.
 */
export function HeaderMenu({
	entries,
	label = "More actions",
	size = "default",
}: {
	entries: readonly SheetEntry[];
	label?: string;
	size?: "default" | "sm";
}) {
	const phone = usePhoneLayout();
	const rows = shownEntries(entries);
	if (rows.length === 0) {
		return null;
	}
	const button = { variant: "outline", size: size === "sm" ? "icon-sm" : "icon" } as const;
	if (phone) {
		return (
			<Button
				{...button}
				aria-label={label}
				aria-haspopup="menu"
				onClick={() => openPhoneMenu({ kind: "entries", name: label, entries: rows })}
			>
				<Ellipsis />
			</Button>
		);
	}
	return (
		<MenuRoot>
			<MenuTrigger render={<Button {...button} aria-label={label} />}>
				<Ellipsis />
			</MenuTrigger>
			<MenuPopup sideOffset={6} align="end" className={popup}>
				<MenuItems items={rows} />
			</MenuPopup>
		</MenuRoot>
	);
}
