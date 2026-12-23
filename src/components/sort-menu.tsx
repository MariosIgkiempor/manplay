import { MenuItemIndicator, MenuRadioGroup, MenuRadioItem, MenuTrigger } from "@ui-sdk/react/menu";
import {
	Activity,
	ArrowDownWideNarrow,
	ArrowUpNarrowWide,
	CalendarDays,
	CalendarPlus,
	Check,
	Clock,
	Disc3,
	KeyRound,
	ListMusic,
	ListOrdered,
	Mic2,
	Type,
} from "lucide-react";
import type { ComponentProps, ReactNode } from "react";
import { SheetHead } from "#/components/phone/bottom-sheet.tsx";
import { MenuPopup, MenuRoot } from "#/components/ui/popup.tsx";
import { openPhoneMenu } from "#/lib/phone-menu.ts";
import type { ListSort, SortOption } from "#/lib/sorting.ts";
import { usePhoneLayout } from "#/lib/use-phone-layout.ts";
import { cn } from "#/lib/utils.ts";

/** An icon for each way of sorting, matching the icons the values have elsewhere. */
const ICONS: Record<string, ReactNode> = {
	list: <ListOrdered />,
	title: <Type />,
	name: <Mic2 />,
	artist: <Mic2 />,
	album: <Disc3 />,
	added: <CalendarPlus />,
	year: <CalendarDays />,
	bpm: <Activity />,
	key: <KeyRound />,
	duration: <Clock />,
	songs: <ListMusic />,
	albums: <Disc3 />,
};

const item =
	"flex cursor-default items-center gap-2.5 rounded-md px-2 py-1.5 text-sm outline-none data-[highlighted]:bg-muted [&_svg]:size-4 [&_svg]:shrink-0";

const TRIGGER =
	"flex h-7 items-center gap-1.5 rounded-md px-2 text-muted-foreground text-xs outline-none transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/60 disabled:pointer-events-none disabled:opacity-50 data-[open]:bg-muted data-[open]:text-foreground [&_svg]:size-3.5";

/** What a list is sorted by, as a button that opens the choices and the direction. */
export function SortMenu<K extends string>({
	options,
	value,
	onChange,
	segment = false,
	disabled = false,
	className,
}: {
	options: readonly SortOption<K>[];
	value: ListSort<K>;
	onChange: (sort: ListSort<K>) => void;
	/** Shown as one segment of a page header's button group, sized and outlined like its buttons. */
	segment?: boolean;
	disabled?: boolean;
	className?: string | undefined;
}) {
	const phone = usePhoneLayout();
	const current = options.find((o) => o.key === value.key) ?? options[0];
	if (!current) {
		return null;
	}
	const direction = current.directions[value.desc ? 1 : 0];
	const Arrow = value.desc ? ArrowDownWideNarrow : ArrowUpNarrowWide;
	if (phone) {
		const title = "Sort by";
		return (
			<button
				type="button"
				aria-haspopup="menu"
				disabled={disabled}
				{...(segment ? { "data-slot": "button", "data-variant": "outline" } : {})}
				className={cn(TRIGGER, className)}
				onClick={() =>
					openPhoneMenu({
						kind: "entries",
						name: title,
						head: <SheetHead title={title} />,
						entries: [
							...options.map((o) => ({
								label: o.label,
								icon: ICONS[o.key],
								checked: o.key === value.key,
								onSelect: () => onChange({ key: o.key, desc: o.desc ?? false }),
							})),
							"separator",
							...current.directions.map((label, i) => ({
								label,
								icon: i === 1 ? <ArrowDownWideNarrow /> : <ArrowUpNarrowWide />,
								checked: value.desc === (i === 1),
								onSelect: () => onChange({ key: value.key, desc: i === 1 }),
							})),
						],
					})
				}
			>
				<Arrow />
				{current.label}
			</button>
		);
	}
	return (
		<MenuRoot>
			<MenuTrigger
				disabled={disabled}
				// In a ButtonGroup it is drawn as one of the group's buttons. UI SDK names its trigger's
				// slot itself, so the group's slot goes on the element it renders.
				{...(segment
					? {
							render: (props: ComponentProps<"button">) => (
								<button {...props} type="button" data-slot="button" data-variant="outline" />
							),
						}
					: {})}
				data-hint={`Sorted by ${current.label.toLowerCase()}, ${direction.toLowerCase()}`}
				className={cn(TRIGGER, className)}
			>
				<Arrow />
				{current.label}
			</MenuTrigger>
			<MenuPopup sideOffset={4} align="end" className="card-surface w-60 p-1 outline-none">
				<MenuRadioGroup
					value={value.key}
					onValueChange={(key: K) => {
						const option = options.find((o) => o.key === key);
						onChange({ key, desc: option?.desc ?? false });
					}}
				>
					{options.map((o) => (
						<MenuRadioItem key={o.key} value={o.key} className={item} closeOnSelect>
							<span className="text-muted-foreground">{ICONS[o.key]}</span>
							<span className="flex-1">{o.label}</span>
							<MenuItemIndicator className="text-primary">
								<Check />
							</MenuItemIndicator>
						</MenuRadioItem>
					))}
				</MenuRadioGroup>
				{/* Direction, worded for the chosen sort; stays open so both can be set at once. */}
				<MenuRadioGroup
					value={value.desc ? "desc" : "asc"}
					onValueChange={(d: string) => onChange({ key: value.key, desc: d === "desc" })}
					className="mt-1 grid grid-cols-2 gap-1 border-t px-1 pt-2 pb-1"
				>
					{(["asc", "desc"] as const).map((d, i) => {
						const Icon = d === "desc" ? ArrowDownWideNarrow : ArrowUpNarrowWide;
						return (
							<MenuRadioItem
								key={d}
								value={d}
								closeOnSelect={false}
								className={cn(
									"flex cursor-default items-center justify-center gap-1.5 rounded-md border px-2 py-1 text-xs outline-none data-[highlighted]:bg-muted [&_svg]:size-3.5 [&_svg]:shrink-0",
									(d === "desc") === value.desc
										? "border-primary/40 bg-primary/10 text-foreground"
										: "border-transparent text-muted-foreground",
								)}
							>
								<Icon />
								<span className="truncate">{current.directions[i]}</span>
							</MenuRadioItem>
						);
					})}
				</MenuRadioGroup>
			</MenuPopup>
		</MenuRoot>
	);
}
