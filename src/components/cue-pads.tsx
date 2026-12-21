import { Crosshair, Palette, PencilLine, Trash2 } from "lucide-react";
import { useState } from "react";
import { InlineInput } from "#/components/inline-edit.tsx";
import { type MenuEntry, RowMenu } from "#/components/menu.tsx";
import { CUE_COLORS, type Cue, PAD_LETTERS, stamp } from "#/lib/cues.ts";
import { PAD, PAD_EMPTY, padTint } from "#/lib/deck-look.ts";
import { askName } from "#/lib/phone-name.ts";
import type { ShortcutId } from "#/lib/shortcuts.ts";
import { tourTarget } from "#/lib/tutorial-script.ts";
import { usePhoneLayout } from "#/lib/use-phone-layout.ts";
import { keyHint, useShortcutLabel } from "#/lib/use-shortcuts.ts";
import { cn } from "#/lib/utils.ts";

/** The shortcut of pad `slot` (0 for A). */
const padShortcut = (slot: number) => `pad${Math.min(8, Math.max(1, slot + 1))}` as ShortcutId;

interface PadActions {
	/** Set, or move, hot cue `slot` to the playhead. */
	onSet: (slot: number) => void;
	onJump: (time: number) => void;
	onChange: (slot: number, patch: Partial<Cue>) => void;
	onDelete: (slot: number) => void;
}

function padMenu(cue: Cue, slot: number, a: PadActions, rename: () => void): MenuEntry[] {
	return [
		{ label: "Move to playhead", icon: <Crosshair />, onSelect: () => a.onSet(slot) },
		{ label: "Rename", icon: <PencilLine />, onSelect: rename },
		{
			label: "Color",
			icon: <Palette />,
			items: CUE_COLORS.map((c) => ({
				label: c.name,
				icon: (
					<span
						className={cn(
							"size-3 rounded-sm ring-1 ring-foreground/20",
							cue.color === c.hex && "ring-2 ring-foreground",
						)}
						style={{ background: c.hex }}
					/>
				),
				onSelect: () => a.onChange(slot, { color: c.hex }),
			})),
		},
		"separator",
		{ label: "Delete", icon: <Trash2 />, destructive: true, onSelect: () => a.onDelete(slot) },
	];
}

/**
 * One pad, as on a CDJ: lit in its colour when set (press to jump there), dashed when free
 * (press to set it at the playhead). Right-click a set pad for the rest.
 */
function Pad({ slot, cue, actions }: { slot: number; cue: Cue | undefined; actions: PadActions }) {
	const letter = PAD_LETTERS[slot] ?? "";
	const padKey = keyHint(useShortcutLabel(padShortcut(slot)));
	const tour = slot === 0 ? tourTarget("deck-pad-a") : {};
	return cue ? (
		<SetPad slot={slot} cue={cue} actions={actions} />
	) : (
		<button
			type="button"
			{...tour}
			onClick={() => actions.onSet(slot)}
			data-hint={`Set hot cue ${letter} at the playhead${padKey}`}
			className={cn(
				PAD,
				PAD_EMPTY,
				"group @container relative justify-center outline-none focus-visible:ring-2 focus-visible:ring-ring/60",
			)}
		>
			{/* The letter sits in the middle and moves to the pad's left for "Set here". */}
			<span className="pointer-coarse:-translate-x-[calc(50cqw-0.875rem)] font-semibold text-xs transition-[translate] motion-pop group-hover:-translate-x-[calc(50cqw-0.875rem)] group-data-tour-lit:-translate-x-[calc(50cqw-0.875rem)] motion-reduce:transition-none">
				{letter}
			</span>
			<span className="absolute inset-y-0 right-1.5 left-6 flex items-center truncate text-muted-foreground text-xs opacity-0 pointer-coarse:opacity-100 transition-opacity motion-pop group-hover:opacity-100 group-data-tour-lit:opacity-100 motion-reduce:transition-none">
				Set here
			</span>
		</button>
	);
}

/** A pad with a cue on it: press to jump there; right-click to move, rename, colour or delete. */
function SetPad({ slot, cue, actions }: { slot: number; cue: Cue; actions: PadActions }) {
	const [renaming, setRenaming] = useState(false);
	const phone = usePhoneLayout();
	const letter = PAD_LETTERS[slot] ?? "";
	const startRenaming = () =>
		phone
			? askName({
					title: `Name hot cue ${letter}`,
					initial: cue.name,
					mayBeBlank: true,
					parse: (v) => v.trim(),
					onName: (name) => actions.onChange(slot, { name }),
				})
			: setRenaming(true);
	const padKey = keyHint(useShortcutLabel(padShortcut(slot)));
	const color = cue.color || CUE_COLORS[0].hex;
	return (
		<RowMenu
			label={`Hot cue ${letter}`}
			items={padMenu(cue, slot, actions, startRenaming)}
			render={
				<div
					data-lit=""
					className={cn(PAD, "lights-up relative gap-2 overflow-hidden px-2 text-left")}
					style={padTint(color)}
				/>
			}
		>
			<button
				type="button"
				onClick={() => actions.onJump(cue.start)}
				data-hint={`Jump to hot cue ${letter}${padKey}`}
				className="absolute inset-0 outline-none focus-visible:ring-2 focus-visible:ring-ring/60"
				aria-label={`Jump to hot cue ${letter}`}
			/>
			<span className="pointer-events-none relative font-semibold text-xs">{letter}</span>
			{renaming ? (
				<span className="relative min-w-0 flex-1">
					<InlineInput
						initial={cue.name}
						label={`Name hot cue ${letter}`}
						className="h-6 text-xs"
						parse={(v) => v.trim()}
						onCancel={() => setRenaming(false)}
						onCommit={(name) => {
							setRenaming(false);
							actions.onChange(slot, { name });
						}}
					/>
				</span>
			) : (
				<span className="pointer-events-none relative truncate text-xs">
					{cue.name || <span className="text-muted-foreground">{stamp(cue.start)}</span>}
				</span>
			)}
		</RowMenu>
	);
}

/** The eight hot cue pads in one row, under the deck's waveform. */
export function PadStrip({ cues, actions }: { cues: readonly Cue[]; actions: PadActions }) {
	return (
		<fieldset className="grid grid-cols-4 gap-1.5 sm:grid-cols-8" aria-label="Hot cues">
			{PAD_LETTERS.map((_, slot) => (
				<Pad
					// biome-ignore lint/suspicious/noArrayIndexKey: pads are fixed places A–H
					key={slot}
					slot={slot}
					cue={cues.find((c) => c.slot === slot)}
					actions={actions}
				/>
			))}
		</fieldset>
	);
}
