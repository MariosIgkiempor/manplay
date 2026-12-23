import { Popover, PopoverTrigger } from "@ui-sdk/react/popover";
import { SlidersHorizontal } from "lucide-react";
import { type ReactNode, useId, useState } from "react";
import { FormFooter } from "#/components/form-frame.tsx";
import { Button } from "#/components/ui/button.tsx";
import { ChoicePill } from "#/components/ui/choice-pill.tsx";
import { GrowPopup } from "#/components/ui/popup.tsx";
import { Switch } from "#/components/ui/switch.tsx";
import { LIST_GROUP } from "#/lib/list-motion.ts";
import {
	BEAT_GRIDS,
	CONTROL_AMOUNTS,
	DECK_LAYOUTS,
	DEFAULT_VIEW,
	isDefaultView,
	MATCH_SHOWS,
	type PerformView,
	PLAYHEADS,
	ROW_DENSITIES,
	SONG_COLUMNS,
	type SongColumn,
	WAVE_COLOURS,
	WAVE_SHAPES,
	ZOOMS,
} from "#/lib/perform-view.ts";
import { typeScale } from "#/lib/type-scale.ts";

/** The settings that are one choice out of a few. */
type ChoiceKey = Exclude<keyof PerformView, "columns" | "shortcuts">;

/** One setting as the card shows it: its name, its choices in order, and what each is called. */
interface Choice<K extends ChoiceKey> {
	key: K;
	label: string;
	options: readonly PerformView[K][];
	names: Record<PerformView[K], string>;
}

const choice = <K extends ChoiceKey>(
	key: K,
	label: string,
	options: readonly PerformView[K][],
	names: Record<PerformView[K], string>,
): Choice<K> => ({ key, label, options, names });

const CONTROLS = choice("controls", "Controls", CONTROL_AMOUNTS, {
	full: "All",
	slim: "Slim",
	none: "None",
});
const LAYOUT = choice("layout", "Decks show", DECK_LAYOUTS, {
	beside: "Waveforms",
	stacked: "Stacked waveforms",
	turntable: "Turntables",
});
const COLOUR = choice("waveColour", "Colour", WAVE_COLOURS, {
	theme: "Theme",
	blue: "Blue",
	spectrum: "Spectrum",
	mono: "Mono",
});
const SHAPE = choice("waveShape", "Shape", WAVE_SHAPES, {
	mirrored: "Mirrored",
	bottom: "From the foot",
});
const PLAYHEAD = choice("playhead", "Playhead", PLAYHEADS, {
	centre: "Centre",
	third: "A third in",
});
const BEAT_GRID = choice("beatGrid", "Beat grid", BEAT_GRIDS, {
	lines: "Lines",
	ticks: "Ticks",
	off: "Off",
});
// Named by all the view shows: the setting counts each side of its centre.
const ZOOM = choice("zoom", "Zoom", ZOOMS, { "2": "4 s", "4": "8 s", "8": "16 s" });
const ROWS = choice("rowDensity", "Rows", ROW_DENSITIES, {
	compact: "Compact",
	normal: "Normal",
	roomy: "Roomy",
});
const MATCH = choice("match", "Songs that suit the live one", MATCH_SHOWS, {
	off: "As the rest",
	mark: "Marked",
	dim: "Rest dimmed",
});

const COLUMN_NAMES: Record<SongColumn, string> = {
	cover: "Cover",
	genre: "Genre",
	year: "Year",
	tags: "Tags",
};

/**
 * The View key in Perform's header and the card it grows into: how much of the controls shows,
 * what the decks show of their songs and how a waveform is drawn, and what the song list shows.
 * Each change is seen at once on the page behind, and is kept for this computer.
 */
export function ViewSettings({
	view,
	onChange,
}: {
	view: PerformView;
	onChange: (next: PerformView) => void;
}) {
	const [open, setOpen] = useState(false);
	const row = <K extends ChoiceKey>(setting: Choice<K>) => (
		<Row label={setting.label}>
			<ChoicePill
				label={setting.label}
				value={view[setting.key]}
				onChange={(value: PerformView[K]) => onChange({ ...view, [setting.key]: value })}
				sides={setting.options.map((option) => ({
					value: option,
					label: setting.names[option],
				}))}
			/>
		</Row>
	);
	return (
		<Popover open={open} onOpenChange={setOpen}>
			<PopoverTrigger
				render={<Button type="button" size="sm" variant={open ? "secondary" : "ghost"} />}
			>
				<SlidersHorizontal />
				View
			</PopoverTrigger>
			<GrowPopup align="end" title="View" className="w-[33rem]">
				<div {...LIST_GROUP} className="flex flex-col divide-y divide-hairline">
					<Section name="Decks">
						{row(LAYOUT)}
						{row(CONTROLS)}
						{/* With no controls there is nothing to write them on. */}
						{view.controls !== "none" && (
							<Row label="Keyboard shortcuts">
								<Switch
									checked={view.shortcuts}
									onChange={(shortcuts) => onChange({ ...view, shortcuts })}
									label="Keyboard shortcuts"
								/>
							</Row>
						)}
					</Section>
					{/* A turntable has no waveform to draw. */}
					{view.layout !== "turntable" && (
						<Section name="Waveform">
							{row(COLOUR)}
							{row(SHAPE)}
							{row(PLAYHEAD)}
							{row(BEAT_GRID)}
							{row(ZOOM)}
						</Section>
					)}
					<Section name="Songs">
						{row(ROWS)}
						{row(MATCH)}
						<Row label="More columns">
							<span className="flex items-center gap-4">
								{SONG_COLUMNS.map((column) => (
									<ColumnSwitch
										key={column}
										name={COLUMN_NAMES[column]}
										on={view.columns[column]}
										onChange={(on) =>
											onChange({ ...view, columns: { ...view.columns, [column]: on } })
										}
									/>
								))}
							</span>
						</Row>
					</Section>
				</div>
				{!isDefaultView(view) && (
					<FormFooter>
						<Button type="button" size="sm" variant="ghost" onClick={() => onChange(DEFAULT_VIEW)}>
							Reset
						</Button>
					</FormFooter>
				)}
			</GrowPopup>
		</Popover>
	);
}

/** One of the song list's extra columns, on or off. */
function ColumnSwitch({
	name,
	on,
	onChange,
}: {
	name: string;
	on: boolean;
	onChange: (on: boolean) => void;
}) {
	const id = useId();
	return (
		<span className="flex items-center gap-1.5 text-muted-foreground text-xs">
			<label htmlFor={id} className="cursor-pointer">
				{name}
			</label>
			<Switch id={id} checked={on} onChange={onChange} label={`${name} column`} />
		</span>
	);
}

/** A group of settings under its name. */
function Section({ name, children }: { name: string; children: ReactNode }) {
	return (
		<section aria-label={name} className="flex flex-col gap-2 px-4 py-3">
			<h3 className={typeScale.figureCaption}>{name}</h3>
			{children}
		</section>
	);
}

/** One setting: its name, and its choices at the row's end. */
function Row({ label, children }: { label: string; children: ReactNode }) {
	return (
		<div className="flex min-h-7 items-center justify-between gap-4">
			{/* The control names itself to a screen reader. */}
			<span aria-hidden="true" className="text-sm">
				{label}
			</span>
			<div className="min-w-0 shrink-0">{children}</div>
		</div>
	);
}
