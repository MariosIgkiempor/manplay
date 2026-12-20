import { Switch as SwitchPrimitive, SwitchThumb } from "@ui-sdk/react/switch";
import type { TourTarget } from "#/lib/tutorial-script.ts";
import { cn } from "#/lib/utils.ts";

/** On/off toggle. Behaviour (keyboard, ARIA, form value) comes from UI SDK; the look is ours. */
export function Switch({
	checked,
	onChange,
	label,
	disabled = false,
	id,
	tour,
}: {
	checked: boolean;
	onChange: (on: boolean) => void;
	label: string;
	disabled?: boolean;
	id?: string;
	/** The tutorial's name for this switch, to light it up. */
	tour?: TourTarget;
}) {
	return (
		<SwitchPrimitive
			{...(id === undefined ? {} : { id })}
			checked={checked}
			onCheckedChange={(on) => onChange(on)}
			aria-label={label}
			data-tour={tour}
			disabled={disabled}
			className={cn(
				"touch-target relative inline-flex h-5 w-9 pointer-coarse:h-[1.9375rem] pointer-coarse:w-[3.1875rem] shrink-0 cursor-pointer items-center rounded-full border border-foreground/10 bg-foreground/10 transition-colors",
				"outline-none focus-visible:ring-2 focus-visible:ring-ring/60",
				"data-checked:border-primary/60 data-checked:bg-primary",
				"data-disabled:cursor-default data-disabled:opacity-50",
			)}
		>
			<SwitchThumb
				className={cn(
					"size-3.5 pointer-coarse:size-[1.5625rem] translate-x-0.5 rounded-full bg-foreground/85 shadow-sm transition-transform motion-pop motion-reduce:transition-none",
					"data-checked:translate-x-[1.125rem] pointer-coarse:data-checked:translate-x-[1.375rem] data-checked:bg-primary-foreground",
				)}
			/>
		</SwitchPrimitive>
	);
}
