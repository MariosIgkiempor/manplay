import {
	MenuCheckboxItem,
	MenuItem,
	MenuItemIndicator,
	MenuSeparator,
	MenuTrigger,
} from "@ui-sdk/react/menu";
import { Check, Ellipsis } from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "#/components/ui/button.tsx";
import { MenuPopup, MenuRoot } from "#/components/ui/popup.tsx";
import { menuItem, popup } from "#/lib/menu-styles.ts";
import { openPhoneMenu } from "#/lib/phone-menu.ts";
import { usePhoneLayout } from "#/lib/use-phone-layout.ts";
import { cn } from "#/lib/utils.ts";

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

/** The entries to draw: a line only between two groups of rows. */
function shown(entries: readonly HeaderMenuEntry[]): (HeaderMenuItem | "separator")[] {
	const out: (HeaderMenuItem | "separator")[] = [];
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
	entries: readonly HeaderMenuEntry[];
	label?: string;
	size?: "default" | "sm";
}) {
	const phone = usePhoneLayout();
	const rows = shown(entries);
	if (rows.length === 0) {
		return null;
	}
	const button = { variant: "outline", size: size === "sm" ? "icon-sm" : "icon" } as const;
	if (phone) {
		const [only, ...others] = rows;
		if (only && only !== "separator" && only.alone && others.length === 0) {
			return (
				<Button variant="outline" aria-label={only.label} onClick={only.onSelect}>
					{only.alone}
				</Button>
			);
		}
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
				{rows.map((row, n) =>
					row === "separator" ? (
						<MenuSeparator
							// biome-ignore lint/suspicious/noArrayIndexKey: separators have no identity of their own
							key={`sep-${n}`}
							className="-mx-1 my-1 h-px bg-border"
						/>
					) : row.checked === undefined ? (
						<MenuItem
							key={row.label}
							data-hint={row.hint}
							disabled={row.disabled ?? false}
							onSelect={() => {
								row.onSelect();
							}}
							className={cn(menuItem, row.destructive && "text-destructive")}
						>
							{row.icon}
							{row.label}
						</MenuItem>
					) : (
						<MenuCheckboxItem
							key={row.label}
							value={row.label}
							data-hint={row.hint}
							disabled={row.disabled ?? false}
							checked={row.checked}
							onCheckedChange={row.onSelect}
							className={menuItem}
						>
							<MenuItemIndicator keepMounted className="data-[unchecked]:invisible">
								<Check />
							</MenuItemIndicator>
							{row.label}
						</MenuCheckboxItem>
					),
				)}
			</MenuPopup>
		</MenuRoot>
	);
}
