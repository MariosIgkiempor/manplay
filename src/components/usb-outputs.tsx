import { ChevronDown } from "lucide-react";
import { type ReactNode, useId, useState } from "react";
import { BrandGlyph } from "#/components/brand-icon.tsx";
import { FolderFileNamesEditor, Highlighted } from "#/components/folder-file-names-editor.tsx";
import { Switch } from "#/components/ui/switch.tsx";
import { SegmentedPill } from "#/components/view-toggle.tsx";
import type { FolderFileNames, RekordboxFormats, UsbOutputs } from "#/lib/api.ts";
import { formatFolderFileName } from "#/lib/folder-file-names.ts";
import { LIST_EDGE } from "#/lib/list-edge-motion.ts";
import { ROWS } from "#/lib/page-layout.ts";
import { isLinux } from "#/lib/platform.ts";
import { useUiSetting } from "#/lib/queries.ts";
import {
	parseVirtualDjComputer,
	REKORDBOX_FORMATS,
	rekordboxFormatsName,
	USB_OUTPUTS,
	type UsbOutput,
	type UsbOutputOption,
	VIRTUALDJ_COMPUTER_SETTING,
	VIRTUALDJ_COMPUTERS,
	type VirtualDjComputer,
} from "#/lib/usb-outputs.ts";
import { usePhoneLayout } from "#/lib/use-phone-layout.ts";
import { cn } from "#/lib/utils.ts";

/** A format's further choices: what they are called, their current value, and the controls. */
interface Extra {
	label: string;
	summary: ReactNode;
	controls: ReactNode;
}

/**
 * The formats the export writes, as a list of settings: each with its switch and what it is for,
 * and, when it has further choices, a summary of them that opens to change them. Remembered for
 * the drive with the export.
 */
export function UsbOutputsSettings({
	outputs,
	onChange,
	fileNames,
	onFileNames,
}: {
	outputs: UsbOutputs;
	onChange: (outputs: UsbOutputs) => void;
	fileNames: FolderFileNames;
	onFileNames: (parts: FolderFileNames) => void;
}) {
	const [computer, setComputer] = useUiSetting<VirtualDjComputer>(
		VIRTUALDJ_COMPUTER_SETTING,
		"mac",
		parseVirtualDjComputer,
	);
	const extras: Partial<Record<UsbOutput, Extra>> = {
		rekordbox: {
			label: "Libraries",
			summary: rekordboxFormatsName(outputs.rekordboxFormats),
			controls: (
				<RekordboxFormatsChoice
					formats={outputs.rekordboxFormats}
					onChange={(rekordboxFormats) => onChange({ ...outputs, rekordboxFormats })}
				/>
			),
		},
		// VirtualDJ names songs by their path on its own computer, and it does not run on Linux.
		...(isLinux && {
			virtualDj: {
				label: "Made for",
				summary: VIRTUALDJ_COMPUTERS.find((c) => c.value === computer)?.label,
				controls: <VirtualDjComputerChoice computer={computer} onChange={setComputer} />,
			},
		}),
		playlistFolders: {
			label: "File names",
			summary: <Highlighted text={formatFolderFileName(fileNames)} />,
			controls: <FolderFileNamesEditor parts={fileNames} onChange={onFileNames} />,
		},
	};
	return (
		<section aria-label="Formats" className="space-y-1.5">
			<h3 className="px-1 font-medium text-muted-foreground text-xs">Formats</h3>
			<div {...LIST_EDGE} className={cn(ROWS, "border-hairline border-y")}>
				{USB_OUTPUTS.map((option) => (
					<OutputRow
						key={option.key}
						option={option}
						on={outputs[option.key]}
						onSwitch={(on) => onChange({ ...outputs, [option.key]: on })}
						extra={extras[option.key]}
					/>
				))}
			</div>
		</section>
	);
}

function OutputRow({
	option,
	on,
	onSwitch,
	extra,
}: {
	option: UsbOutputOption;
	on: boolean;
	onSwitch: (on: boolean) => void;
	extra: Extra | undefined;
}) {
	const [open, setOpen] = useState(false);
	const switchId = useId();
	const panelId = useId();
	const showExtra = on && extra !== undefined;
	return (
		<div className="px-3 py-2.5">
			<div className={cn("flex gap-3", option.detail ? "items-start" : "items-center")}>
				<span className="flex size-6 shrink-0 items-center justify-center text-muted-foreground">
					{option.brand ? (
						<BrandGlyph brand={option.brand} className="size-6" />
					) : (
						<option.icon className="size-5" />
					)}
				</span>
				<div className="min-w-0 flex-1">
					<label htmlFor={switchId} className="block font-medium text-sm">
						{option.title}
					</label>
					{option.detail && (
						<p className="mt-0.5 text-pretty text-muted-foreground text-xs leading-relaxed">
							{option.detail}
						</p>
					)}
				</div>
				<Switch
					id={switchId}
					label={option.title}
					checked={on}
					onChange={onSwitch}
					{...(option.key === "serato" ? { tour: "usb-format" as const } : {})}
				/>
			</div>
			{showExtra && (
				<div
					className={cn(
						"mt-2.5 ml-9 overflow-hidden rounded-lg border bg-muted/40",
						open && "bg-muted/60",
					)}
				>
					<button
						type="button"
						aria-expanded={open}
						aria-controls={panelId}
						onClick={() => setOpen(!open)}
						className="flex pointer-coarse:min-h-11 w-full items-center gap-3 px-3 py-2 text-left text-xs outline-none transition-colors hover:bg-muted focus-visible:bg-muted"
					>
						<span className="shrink-0 text-muted-foreground">{extra.label}</span>
						{/* Open, the controls show the value; the summary would only repeat it. */}
						<span className="min-w-0 flex-1 truncate text-right text-foreground">
							{open ? null : extra.summary}
						</span>
						<ChevronDown
							className={cn(
								"size-3.5 shrink-0 text-muted-foreground transition-transform motion-reduce:transition-none",
								open && "rotate-180",
							)}
						/>
					</button>
					{open && (
						<div id={panelId} className="fold-in border-t px-3 py-3">
							{extra.controls}
						</div>
					)}
				</div>
			)}
		</div>
	);
}

type RekordboxChoice = "both" | keyof RekordboxFormats;

const REKORDBOX_CHOICES: readonly { value: RekordboxChoice; label: string }[] = [
	{ value: "both", label: "Both" },
	...REKORDBOX_FORMATS.map((f) => ({ value: f.key, label: f.title })),
];

function choiceOf(formats: RekordboxFormats): RekordboxChoice {
	if (formats.deviceLibrary && formats.oneLibrary) {
		return "both";
	}
	return formats.deviceLibrary ? "deviceLibrary" : "oneLibrary";
}

function formatsOf(choice: RekordboxChoice): RekordboxFormats {
	return {
		deviceLibrary: choice !== "oneLibrary",
		oneLibrary: choice !== "deviceLibrary",
	};
}

/** Which of rekordbox's libraries to write, as one choice of three, and who can read it. */
function RekordboxFormatsChoice({
	formats,
	onChange,
}: {
	formats: RekordboxFormats;
	onChange: (formats: RekordboxFormats) => void;
}) {
	const name = useId();
	const choice = choiceOf(formats);
	const left = REKORDBOX_FORMATS.find((f) => !formats[f.key]);
	return (
		<fieldset className="space-y-2.5">
			<legend className="sr-only">rekordbox libraries to write</legend>
			<Segments
				name={name}
				label="rekordbox libraries to write"
				choices={REKORDBOX_CHOICES}
				value={choice}
				onChange={(value) => onChange(formatsOf(value))}
			/>
			<ul className="space-y-1 text-xs">
				{REKORDBOX_FORMATS.map((f) => (
					<li
						key={f.key}
						className={cn(
							"flex items-baseline gap-2",
							formats[f.key] ? "text-foreground" : "text-muted-foreground line-through",
						)}
					>
						<span className="w-24 shrink-0 font-medium">{f.title}</span>
						<span className={cn(formats[f.key] && "text-muted-foreground")}>{f.players}</span>
					</li>
				))}
			</ul>
			{left && (
				<p className="text-muted-foreground text-xs">
					A {left.title} already on the drive is removed, with a copy kept.
				</p>
			)}
		</fieldset>
	);
}

/** One choice of a few, as a row of segments. */
function Segments<T extends string>({
	name,
	label,
	choices,
	value,
	onChange,
}: {
	name: string;
	label: string;
	choices: readonly { value: T; label: string }[];
	value: T;
	onChange: (value: T) => void;
}) {
	const phone = usePhoneLayout();
	if (phone) {
		return <SegmentedPill label={label} items={choices} value={value} onChange={onChange} />;
	}
	return (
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
	);
}

/** Which kind of computer the drive's VirtualDJ library is written for, and what that means. */
function VirtualDjComputerChoice({
	computer,
	onChange,
}: {
	computer: VirtualDjComputer;
	onChange: (computer: VirtualDjComputer) => void;
}) {
	const name = useId();
	return (
		<fieldset className="space-y-2.5">
			<legend className="sr-only">The computer VirtualDJ runs on</legend>
			<Segments
				name={name}
				label="The computer VirtualDJ runs on"
				choices={VIRTUALDJ_COMPUTERS}
				value={computer}
				onChange={onChange}
			/>
			<p className="text-pretty text-muted-foreground text-xs leading-relaxed">
				{VIRTUALDJ_COMPUTERS.find((c) => c.value === computer)?.note}
			</p>
		</fieldset>
	);
}
