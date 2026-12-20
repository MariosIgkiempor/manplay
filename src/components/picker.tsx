import { MenuItemIndicator, MenuRadioGroup, MenuRadioItem, MenuTrigger } from "@ui-sdk/react/menu";
import { Check, ChevronsUpDown, type LucideIcon } from "lucide-react";
import { SheetHead } from "#/components/phone/bottom-sheet.tsx";
import { MenuPopup, MenuRoot } from "#/components/ui/popup.tsx";
import { pickerItem, pickerPopup, pickerTrigger } from "#/lib/menu-styles.ts";
import { openPhoneMenu } from "#/lib/phone-menu.ts";
import { usePhoneLayout } from "#/lib/use-phone-layout.ts";
import { cn } from "#/lib/utils.ts";

export interface PickerOption<T extends string> {
	value: T;
	label: string;
	icon: LucideIcon;
}

/**
 * Picks one of a few options, each with an icon; drawn like the app's inputs so it sits in a row
 * of them. Used where a native select would look foreign.
 */
export function Picker<T extends string>({
	label,
	value,
	options,
	onChange,
	className,
}: {
	label: string;
	value: T;
	options: readonly PickerOption<T>[];
	onChange: (value: T) => void;
	className?: string;
}) {
	const current = options.find((o) => o.value === value) ?? options[0];
	const Icon = current?.icon;
	const phone = usePhoneLayout();
	const face = (
		<>
			{Icon && <Icon className="size-3.5 shrink-0 text-muted-foreground" />}
			<span className="truncate">{current?.label}</span>
			<ChevronsUpDown className="ml-auto size-3.5 shrink-0 text-muted-foreground" />
		</>
	);
	if (phone) {
		return (
			<button
				type="button"
				aria-label={label}
				aria-haspopup="menu"
				className={cn(pickerTrigger, "h-11", className)}
				onClick={() =>
					openPhoneMenu({
						kind: "entries",
						name: label,
						head: <SheetHead title={label} />,
						entries: options.map((o) => ({
							label: o.label,
							icon: <o.icon />,
							checked: o.value === value,
							onSelect: () => onChange(o.value),
						})),
					})
				}
			>
				{face}
			</button>
		);
	}
	return (
		<MenuRoot>
			<MenuTrigger aria-label={label} className={cn(pickerTrigger, className)}>
				{face}
			</MenuTrigger>
			<MenuPopup sideOffset={4} align="start" className={pickerPopup}>
				<MenuRadioGroup value={value} onValueChange={(v: string) => onChange(v as T)}>
					{options.map((o) => (
						<MenuRadioItem key={o.value} value={o.value} className={pickerItem} closeOnSelect>
							<o.icon className="size-3.5 shrink-0 text-muted-foreground" />
							<span className="flex-1">{o.label}</span>
							<MenuItemIndicator className="text-primary">
								<Check className="size-3.5" />
							</MenuItemIndicator>
						</MenuRadioItem>
					))}
				</MenuRadioGroup>
			</MenuPopup>
		</MenuRoot>
	);
}
