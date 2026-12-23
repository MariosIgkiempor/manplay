import { Popover, PopoverTrigger } from "@ui-sdk/react/popover";
import type { ReactNode } from "react";
import { FormSheet } from "#/components/phone/bottom-sheet.tsx";
import { Button } from "#/components/ui/button.tsx";
import { GrowPopup } from "#/components/ui/popup.tsx";
import { LIST_EDGE } from "#/lib/list-edge-motion.ts";
import { usePhoneLayout } from "#/lib/use-phone-layout.ts";
import { cn } from "#/lib/utils.ts";

/** The popup's own room on screen, which is not handed down to what is in it unless asked for. */
const TAKE_HEIGHT = "[--available-height:inherit]";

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
			<GrowPopup align="end" title={title} className={cn("w-[40rem] overflow-hidden", TAKE_HEIGHT)}>
				{/* 6rem is the room the title and the footer take of the same height. */}
				<div
					{...LIST_EDGE}
					className={cn(
						"max-h-[min(36rem,calc(var(--available-height)-6rem))] overflow-y-auto p-4",
						TAKE_HEIGHT,
					)}
				>
					{children}
				</div>
			</GrowPopup>
		</Popover>
	);
}
