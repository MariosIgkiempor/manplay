import { Popover, PopoverTrigger } from "@ui-sdk/react/popover";
import { Scissors, UserRound, X } from "lucide-react";
import { SheetHead } from "#/components/phone/bottom-sheet.tsx";
import { Button } from "#/components/ui/button.tsx";
import { GrowPopup } from "#/components/ui/popup.tsx";
import { useListMotion } from "#/lib/list-motion.ts";
import { applySplit, suggestSplits } from "#/lib/name-split.ts";
import { openPhoneMenu } from "#/lib/phone-menu.ts";
import { useDismissedSplits } from "#/lib/use-dismissed-splits.ts";
import { usePhoneLayout } from "#/lib/use-phone-layout.ts";

/**
 * Pills under a multi-artist field for names that look like several artists in one
 * (`A & B`). Pressing one splits it, and it goes away. The × asks whether the name is really
 * one artist and, if so, stops suggesting it. A pill used or dismissed fades away, and new ones
 * grow in.
 */
export function NameSplitPills({
	value,
	onChange,
}: {
	value: string;
	onChange: (next: string) => void;
}) {
	const { dismissed, dismiss } = useDismissedSplits();
	const splits = suggestSplits(value, dismissed);
	// Kept even when empty, so the last pill still has a list to fade out of.
	const movePills = useListMotion();
	return (
		<div ref={movePills} className="flex flex-wrap items-center gap-1.5 text-xs">
			{splits.map((suggestion) => (
				<span
					key={suggestion.name}
					className="group/pill mt-1 mb-0.5 inline-flex max-w-full items-center rounded-full border border-primary/40 bg-primary/5 text-primary"
				>
					<button
						type="button"
						onClick={() => onChange(applySplit(value, suggestion))}
						data-hint={`Split into ${suggestion.parts.join(", ")}`}
						className="press-squash inline-flex min-w-0 items-center gap-1 [&_svg]:shrink-0 rounded-full py-0.5 pr-1 pl-2 hover:bg-primary/10 pointer-coarse:min-h-11 pointer-coarse:px-3 pointer-coarse:text-sm"
					>
						<Scissors className="size-3" />
						<span>Split</span>
						<span className="hidden max-w-64 truncate group-hover/pill:inline group-focus-within/pill:inline pointer-coarse:inline pointer-coarse:whitespace-normal">
							→ {suggestion.parts.join(", ")}
						</span>
					</button>
					<DismissSplit name={suggestion.name} onDismiss={() => dismiss(suggestion.name)} />
				</span>
			))}
		</div>
	);
}

/** The pill's ×: asks whether the name is one artist, and if so stops suggesting to split it. */
function DismissSplit({ name, onDismiss }: { name: string; onDismiss: () => void }) {
	const phone = usePhoneLayout();
	const trigger = {
		"aria-label": `Dismiss split suggestion for ${name}`,
		className:
			"mr-0.5 flex size-4 shrink-0 pointer-coarse:size-11 items-center justify-center rounded-full hover:bg-primary/10 [&_svg]:size-3 pointer-coarse:[&_svg]:size-4",
	};
	if (phone) {
		return (
			<button
				type="button"
				{...trigger}
				onClick={() =>
					openPhoneMenu({
						kind: "entries",
						name: "One artist?",
						head: (
							<SheetHead title={`Is “${name}” one artist?`}>
								dubpl8 will not suggest splitting this name again.
							</SheetHead>
						),
						entries: [{ label: "Keep as one artist", icon: <UserRound />, onSelect: onDismiss }],
					})
				}
			>
				<X />
			</button>
		);
	}
	return (
		<Popover>
			<PopoverTrigger {...trigger}>
				<X />
			</PopoverTrigger>
			<GrowPopup
				overlap={22}
				className="z-50 w-64 space-y-2 p-3 text-sm"
				onKeyDown={(ev) => ev.stopPropagation()}
			>
				<p>
					Treat <span className="font-medium">{name}</span> as one artist?
				</p>
				<p className="text-muted-foreground text-xs">
					The split suggestion won't appear for this name again.
				</p>
				<Button size="sm" className="w-full" onClick={onDismiss}>
					Don't suggest splitting
				</Button>
			</GrowPopup>
		</Popover>
	);
}
