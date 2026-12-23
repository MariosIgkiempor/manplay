import { useQuery } from "@tanstack/react-query";
import { MenuItemIndicator, MenuRadioGroup, MenuRadioItem, MenuTrigger } from "@ui-sdk/react/menu";
import {
	Check,
	ChevronsUpDown,
	Headphones,
	Laptop,
	type LucideIcon,
	Sparkles,
	Speaker,
	Unplug,
} from "lucide-react";
import { useState } from "react";
import { MenuPopup, MenuRoot } from "#/components/ui/popup.tsx";
import {
	AUTOMATIC_OUTPUT,
	type OutputChoice,
	outputChoiceSchema,
	performOutputs,
	performSetOutput,
} from "#/lib/api.ts";
import { describeError } from "#/lib/errors.ts";
import { pickerItem, pickerPopup } from "#/lib/menu-styles.ts";
import { OUTPUT_KEY } from "#/lib/perform.ts";
import { usePerformFeed, usePerformValue } from "#/lib/perform-feed.ts";
import { useStoredValue } from "#/lib/use-stored-preference.ts";

interface OutputOption {
	/** The radio item's value: one per choice. */
	value: string;
	choice: OutputChoice;
	label: string;
	icon: LucideIcon;
	headphones: boolean;
}

const radioValue = (choice: OutputChoice) =>
	choice.kind === "automatic" ? "automatic" : `named:${choice.name}`;

/**
 * The sound output the decks play on, as a menu of the outputs plugged in now: Automatic, the
 * computer's own marked with a laptop, and those with a headphone pair marked with headphones.
 * A choice is remembered on this device and moves the decks at once, as they stand.
 */
export function OutputPicker() {
	const feed = usePerformFeed();
	const playing = usePerformValue((s) => s.output?.name ?? null, null);
	const unplugged = usePerformValue((s) => s.output?.unplugged ?? null, null);
	const [choice, setChoice] = useStoredValue(OUTPUT_KEY, outputChoiceSchema, AUTOMATIC_OUTPUT);
	const [failure, setFailure] = useState<string | null>(null);
	const devices = useQuery({ queryKey: ["perform-outputs"], queryFn: performOutputs });
	const options: OutputOption[] = [
		{
			value: radioValue(AUTOMATIC_OUTPUT),
			choice: AUTOMATIC_OUTPUT,
			label: "Automatic",
			icon: Sparkles,
			headphones: false,
		},
		...(devices.data ?? []).map((device) => {
			const named: OutputChoice = { kind: "named", name: device.name };
			return {
				value: radioValue(named),
				choice: named,
				label: device.name,
				icon: device.systemDefault ? Laptop : Speaker,
				headphones: device.headphones,
			};
		}),
	];
	const choose = (value: string) => {
		const picked = options.find((option) => option.value === value);
		if (!picked) {
			return;
		}
		setChoice(picked.choice);
		performSetOutput(picked.choice).then(
			(state) => {
				setFailure(null);
				feed.push(state, performance.now());
			},
			(error: unknown) =>
				setFailure(describeError(error instanceof Error ? error.message : String(error)).title),
		);
	};
	return (
		<>
			<MenuRoot
				onOpenChange={(open) => {
					if (open) {
						void devices.refetch();
					}
				}}
			>
				<MenuTrigger
					aria-label="Sound output"
					className="-mx-1 flex min-w-0 shrink-[99] items-center gap-1.5 rounded-md px-1 outline-none transition-colors hover:bg-muted/50 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/60 data-[open]:bg-muted/50 data-[open]:text-foreground [&_svg]:size-3.5 [&_svg]:shrink-0"
				>
					<Speaker />
					<span className="truncate">{playing ?? "No sound output"}</span>
					<ChevronsUpDown className="opacity-60" />
				</MenuTrigger>
				<MenuPopup sideOffset={4} align="start" className={pickerPopup}>
					<MenuRadioGroup
						value={radioValue(choice)}
						onValueChange={(value: string) => choose(value)}
					>
						{options.map((option) => (
							<MenuRadioItem
								key={option.value}
								value={option.value}
								className={pickerItem}
								closeOnSelect
							>
								<option.icon className="size-3.5 shrink-0 text-muted-foreground" />
								<span className="flex-1 truncate">{option.label}</span>
								{option.headphones && (
									<Headphones
										aria-label="Headphone output"
										className="size-3.5 shrink-0 text-muted-foreground"
									/>
								)}
								<MenuItemIndicator className="text-primary">
									<Check className="size-3.5" />
								</MenuItemIndicator>
							</MenuRadioItem>
						))}
					</MenuRadioGroup>
				</MenuPopup>
			</MenuRoot>
			{unplugged !== null && (
				<span className="flex min-w-0 items-center gap-1.5 text-warning [&_svg]:size-3.5 [&_svg]:shrink-0">
					<Unplug /> <span className="truncate">{unplugged} is not plugged in</span>
				</span>
			)}
			{failure !== null && (
				<span role="alert" className="truncate text-destructive">
					{failure}
				</span>
			)}
		</>
	);
}
