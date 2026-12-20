import { Popover, PopoverTrigger } from "@ui-sdk/react/popover";
import type { ReactNode } from "react";
import { FormSheet } from "#/components/phone/bottom-sheet.tsx";
import { Button } from "#/components/ui/button.tsx";
import { GrowPopup } from "#/components/ui/popup.tsx";
import { usePhoneLayout } from "#/lib/use-phone-layout.ts";

/**
 * A setting's button whose form grows out of it and floats over the settings, so nothing moves. On
 * a phone the form rises in a sheet.
 */
export function GrowPopover({
	label,
	title,
	open,
	onOpenChange,
	children,
}: {
	/** The button's words. */
	label: string;
	title: string;
	open: boolean;
	onOpenChange: (open: boolean) => void;
	children: ReactNode;
}) {
	if (usePhoneLayout()) {
		return (
			<>
				<Button type="button" size="sm" variant="outline" onClick={() => onOpenChange(true)}>
					{label}
				</Button>
				<FormSheet open={open} title={title} onClose={() => onOpenChange(false)}>
					{children}
				</FormSheet>
			</>
		);
	}
	return (
		<Popover open={open} onOpenChange={onOpenChange}>
			<PopoverTrigger
				render={<Button type="button" size="sm" variant={open ? "secondary" : "outline"} />}
			>
				{label}
			</PopoverTrigger>
			<GrowPopup align="end" title={title} className="w-[40rem] overflow-hidden">
				<div className="max-h-[min(36rem,var(--available-height,70vh))] overflow-y-auto p-4">
					{open && children}
				</div>
			</GrowPopup>
		</Popover>
	);
}
