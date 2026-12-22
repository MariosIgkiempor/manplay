import { Link, type LinkProps } from "@tanstack/react-router";
import { ChevronRight, Eye, EyeOff } from "lucide-react";
import type { ReactNode } from "react";
import { type MenuEntry, RowMenu } from "#/components/menu.tsx";
import { SheetHead } from "#/components/phone/bottom-sheet.tsx";
import { SwipeActions, swipesOf } from "#/components/phone/swipe-actions.tsx";
import { LIST_GROUP } from "#/lib/list-motion.ts";
import { PAGE_SIDES, ROWS } from "#/lib/page-layout.ts";
import { openPhoneMenu } from "#/lib/phone-menu.ts";
import { typeScale } from "#/lib/type-scale.ts";
import { cn } from "#/lib/utils.ts";

/** Part of a phone's list, its rows split by hairlines, named over them when `title` is given. */
export function PhoneListSection({
	label,
	titled = true,
	children,
}: {
	label: string;
	/** False where the page's own title already says it. */
	titled?: boolean;
	children: ReactNode;
}) {
	return (
		<section {...LIST_GROUP} aria-label={label}>
			{titled && <h2 className={cn(PAGE_SIDES, typeScale.groupTitle, "pt-7 pb-2")}>{label}</h2>}
			<div {...LIST_GROUP} className={ROWS}>
				{children}
			</div>
		</section>
	);
}

/**
 * A playlist or tag in a phone's list: a tap opens it, a swipe left gives the main things to do
 * with it, and holding it everything (`entries`).
 */
export function PhoneListRow({
	link,
	art,
	name,
	display,
	mark,
	facts,
	count,
	entries,
}: {
	link: Pick<LinkProps, "to" | "params">;
	/** Its cover or icon, as a square of the row's height. */
	art: ReactNode;
	name: string;
	/** Its name as drawn, when that is more than its words: with its tags' icons. */
	display?: ReactNode;
	/** Small marks after the name: private, kept. */
	mark?: ReactNode;
	/** A quiet line under the name. */
	facts?: ReactNode;
	/** How many songs; undefined until it is known. */
	count: number | undefined;
	entries: readonly MenuEntry[];
}) {
	return (
		<RowMenu
			label={name}
			items={entries}
			sheetHead={
				<SheetHead art={art} title={name}>
					{facts && <span className="truncate">{facts}</span>}
				</SheetHead>
			}
		>
			<SwipeActions actions={swipesOf(entries)}>
				<Link
					{...link}
					draggable={false}
					className={cn(
						PAGE_SIDES,
						"flex min-h-16 select-none items-center gap-3 py-2 outline-none active:bg-muted/50 focus-visible:bg-muted/50",
					)}
				>
					{art}
					<span className="min-w-0 flex-1">
						<span className="flex min-w-0 items-center gap-1.5 text-md leading-tight">
							<span className="truncate">{display ?? name}</span>
							{mark}
						</span>
						{facts && (
							<span className="mt-0.5 block truncate text-muted-foreground text-xs">{facts}</span>
						)}
					</span>
					{count !== undefined && (
						<span className="shrink-0 text-muted-foreground text-sm tabular-nums">
							<span aria-hidden="true">{count.toLocaleString()}</span>
							<span className="sr-only">{count === 1 ? "1 song" : `${count} songs`}</span>
						</span>
					)}
					<ChevronRight aria-hidden="true" className="size-4 shrink-0 text-muted-foreground/60" />
				</Link>
			</SwipeActions>
		</RowMenu>
	);
}

/** Items hidden on this phone: one quiet row, which lists them in a sheet to show one again. */
export function HiddenRow({
	what,
	items,
}: {
	/** What they are: "playlists". */
	what: string;
	items: readonly { name: string; onShow: () => void }[];
}) {
	if (items.length === 0) {
		return null;
	}
	const title = `Hidden ${what}`;
	return (
		<button
			type="button"
			onClick={() =>
				openPhoneMenu({
					kind: "entries",
					name: title,
					head: <SheetHead title={title} />,
					entries: items.map(({ name, onShow }) => ({
						label: name,
						icon: <Eye />,
						onSelect: onShow,
					})),
				})
			}
			className={cn(
				PAGE_SIDES,
				"flex min-h-12 w-full items-center gap-2 text-left text-muted-foreground text-sm outline-none active:bg-muted/50 focus-visible:bg-muted/50",
			)}
		>
			<EyeOff aria-hidden="true" className="size-4" />
			{items.length.toLocaleString()} hidden
		</button>
	);
}
