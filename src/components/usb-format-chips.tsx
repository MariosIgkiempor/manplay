import { Popover, PopoverTrigger } from "@ui-sdk/react/popover";
import { ChevronDown, FolderTree } from "lucide-react";
import { type ReactNode, useId, useState } from "react";
import { BrandGlyph } from "#/components/brand-icon.tsx";
import { FolderFileNamesEditor } from "#/components/folder-file-names-editor.tsx";
import { FormSheet } from "#/components/phone/bottom-sheet.tsx";
import { GrowPopup } from "#/components/ui/popup.tsx";
import { SegmentedPill } from "#/components/view-toggle.tsx";
import type { ExportSelection, RekordboxFormats } from "#/lib/api.ts";
import { isLinux } from "#/lib/platform.ts";
import { useUiSetting } from "#/lib/queries.ts";
import { tourTarget } from "#/lib/tutorial-script.ts";
import {
	parseVirtualDjComputer,
	REKORDBOX_FORMATS,
	USB_OUTPUTS,
	type UsbOutput,
	type UsbOutputOption,
	VIRTUALDJ_COMPUTER_SETTING,
	VIRTUALDJ_COMPUTERS,
	type VirtualDjComputer,
} from "#/lib/usb-outputs.ts";
import { usePhoneLayout } from "#/lib/use-phone-layout.ts";
import { cn } from "#/lib/utils.ts";

/** A format's own choice, opened from its chip. */
interface ChipChoice {
	title: string;
	/** What is chosen, on the chip. */
	value: string | null;
	/** Chosen unless someone changes it, so a phone's chip leaves it out. */
	usual?: boolean;
	controls: ReactNode;
}

/** The formats an export writes, a chip each: a press switches it on or off. */
export function UsbFormatChips({
	selection,
	onChoose,
}: {
	selection: ExportSelection;
	onChoose: (next: ExportSelection) => void;
}) {
	const { usbOutputs: outputs, usbFolderFileNames: fileNames } = selection;
	const [computer, setComputer] = useUiSetting<VirtualDjComputer>(
		VIRTUALDJ_COMPUTER_SETTING,
		"mac",
		parseVirtualDjComputer,
	);
	const libraries = rekordboxChoiceOf(outputs.rekordboxFormats);
	const choices: Partial<Record<UsbOutput, ChipChoice>> = {
		rekordbox: {
			title: "rekordbox libraries",
			value: libraries === "both" ? "Both libraries" : labelIn(REKORDBOX_CHOICES, libraries),
			usual: libraries === "both",
			controls: (
				<Choices
					label="rekordbox libraries"
					choices={REKORDBOX_CHOICES}
					value={libraries}
					onChange={(choice) =>
						onChoose({
							...selection,
							usbOutputs: { ...outputs, rekordboxFormats: rekordboxFormatsOf(choice) },
						})
					}
				/>
			),
		},
		// VirtualDJ names songs by their path on its own computer, and it does not run on Linux.
		...(isLinux && {
			virtualDj: {
				title: "Made for VirtualDJ on",
				value: labelIn(VIRTUALDJ_COMPUTERS, computer),
				controls: (
					<Choices
						label="The computer VirtualDJ runs on"
						choices={VIRTUALDJ_COMPUTERS}
						value={computer}
						onChange={setComputer}
					/>
				),
			},
		}),
		playlistFolders: {
			title: "File names in the folders",
			value: null,
			controls: (
				<div className="space-y-3">
					<FolderFileNamesEditor
						parts={fileNames}
						onChange={(usbFolderFileNames) => onChoose({ ...selection, usbFolderFileNames })}
					/>
					<p className="text-pretty text-muted-foreground text-xs">
						A song in several playlists is copied into each one's folder.
					</p>
				</div>
			),
		},
	};
	return (
		<fieldset
			aria-label="Formats"
			className="flex min-w-0 flex-wrap items-center gap-1.5 max-sm:contents"
		>
			{USB_OUTPUTS.map((option) => (
				<FormatChip
					key={option.key}
					option={option}
					on={outputs[option.key]}
					onSwitch={(on) =>
						onChoose({ ...selection, usbOutputs: { ...outputs, [option.key]: on } })
					}
					choice={choices[option.key]}
				/>
			))}
		</fieldset>
	);
}

const labelIn = <T,>(choices: readonly { value: T; label: string }[], value: T) =>
	choices.find((c) => c.value === value)?.label ?? null;

const CHIP_HALF =
	"press-squash flex h-full items-center gap-1.5 whitespace-nowrap max-sm:min-w-11 outline-none focus-visible:ring-2 focus-visible:ring-ring/60 focus-visible:ring-inset";

function FormatChip({
	option,
	on,
	onSwitch,
	choice,
}: {
	option: UsbOutputOption;
	on: boolean;
	onSwitch: (on: boolean) => void;
	choice: ChipChoice | undefined;
}) {
	return (
		<span
			className={cn(
				"flex h-8 items-center overflow-hidden rounded-full border text-sm transition-colors max-sm:h-11.5",
				on
					? "border-primary/40 bg-primary/15 text-foreground"
					: "text-muted-foreground hover:bg-muted hover:text-foreground",
			)}
		>
			<button
				type="button"
				aria-pressed={on}
				data-hint={option.hint}
				onClick={() => onSwitch(!on)}
				className={cn(CHIP_HALF, "rounded-full pl-2.5", on && choice ? "pr-1.5" : "pr-3")}
				{...(option.key === "serato" ? tourTarget("usb-format") : {})}
			>
				{option.brand ? (
					<BrandGlyph brand={option.brand} className="size-4" />
				) : (
					<FolderTree aria-hidden="true" className="size-4" />
				)}
				{option.name}
			</button>
			{on && choice && <ChipChoiceButton choice={choice} />}
		</span>
	);
}

/** The end of a chip: what is chosen, opening to change it. */
function ChipChoiceButton({ choice }: { choice: ChipChoice }) {
	const [open, setOpen] = useState(false);
	const phone = usePhoneLayout();
	const look = cn(
		CHIP_HALF,
		"rounded-r-full border-primary/25 border-l pr-2.5 pl-2 text-muted-foreground text-xs hover:text-foreground max-sm:pr-3.5 max-sm:pl-3",
	);
	const name = [choice.title, choice.value].filter(Boolean).join(": ");
	const face = (
		<>
			<span className={cn(choice.usual && "max-sm:hidden")}>{choice.value}</span>
			<ChevronDown aria-hidden="true" className="size-3.5" />
		</>
	);
	if (phone) {
		return (
			<>
				<button
					type="button"
					aria-label={name}
					aria-haspopup="dialog"
					onClick={() => setOpen(true)}
					className={look}
				>
					{face}
				</button>
				<FormSheet open={open} title={choice.title} onClose={() => setOpen(false)}>
					{choice.controls}
				</FormSheet>
			</>
		);
	}
	return (
		<Popover open={open} onOpenChange={setOpen}>
			<PopoverTrigger render={<button type="button" className={look} aria-label={name} />}>
				{face}
			</PopoverTrigger>
			<GrowPopup align="start" title={choice.title} className="w-96 p-3">
				{choice.controls}
			</GrowPopup>
		</Popover>
	);
}

type RekordboxChoice = "both" | keyof RekordboxFormats;

interface Choice<T extends string> {
	value: T;
	label: string;
	/** What a choice means that its name does not say. */
	note?: string;
}

const REKORDBOX_CHOICES: readonly Choice<RekordboxChoice>[] = [
	{ value: "both", label: "Both", note: "Every Pioneer and AlphaTheta player" },
	...REKORDBOX_FORMATS.map((f) => ({ value: f.key, label: f.title, note: `${f.players} only` })),
];

function rekordboxChoiceOf(formats: RekordboxFormats): RekordboxChoice {
	if (formats.deviceLibrary && formats.oneLibrary) {
		return "both";
	}
	return formats.deviceLibrary ? "deviceLibrary" : "oneLibrary";
}

const rekordboxFormatsOf = (choice: RekordboxChoice): RekordboxFormats => ({
	deviceLibrary: choice !== "oneLibrary",
	oneLibrary: choice !== "deviceLibrary",
});

/** One choice of a few, as a row of segments, with what the chosen one means under it. */
function Choices<T extends string>({
	label,
	choices,
	value,
	onChange,
}: {
	label: string;
	choices: readonly Choice<T>[];
	value: T;
	onChange: (value: T) => void;
}) {
	const name = useId();
	const phone = usePhoneLayout();
	const note = choices.find((c) => c.value === value)?.note;
	return (
		<fieldset className="space-y-2">
			<legend className="sr-only">{label}</legend>
			{phone ? (
				<SegmentedPill label={label} items={choices} value={value} onChange={onChange} />
			) : (
				<div className="flex rounded-lg bg-muted p-0.5">
					{choices.map((c) => (
						<label
							key={c.value}
							className={cn(
								"flex flex-1 cursor-pointer items-center justify-center rounded-md px-2 py-1 text-xs transition-colors",
								"has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring/60",
								value === c.value
									? "bg-background font-medium text-foreground shadow-sm"
									: "text-muted-foreground hover:text-foreground",
							)}
						>
							<input
								type="radio"
								name={name}
								value={c.value}
								checked={value === c.value}
								onChange={() => onChange(c.value)}
								className="sr-only"
							/>
							{c.label}
						</label>
					))}
				</div>
			)}
			{note && <p className="text-pretty px-1 text-muted-foreground text-xs">{note}</p>}
		</fieldset>
	);
}
