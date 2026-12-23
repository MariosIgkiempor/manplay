import { ChevronLeft, ChevronRight, Headphones } from "lucide-react";
import { useContext } from "react";
import { DeckKey, Fader, KeyGroup, Knob, LevelMeter } from "#/components/perform/controls.tsx";
import { ShortcutCap, ShortcutsShown } from "#/components/perform/shortcut-cap.tsx";
import {
	type Band,
	CENTRE,
	type Control,
	type DeckId,
	EFFECT_CHANNELS,
	type EffectChannel,
	TOP,
} from "#/lib/api.ts";
import { beatsLabel, deckIndex, deckNumber } from "#/lib/perform.ts";
import { usePerformValue } from "#/lib/perform-feed.ts";
import { performShortcut } from "#/lib/shortcuts.ts";
import { tourTarget } from "#/lib/tutorial-script.ts";
import { typeScale } from "#/lib/type-scale.ts";
import { cn } from "#/lib/utils.ts";

const BANDS: readonly { band: Band; label: string }[] = [
	{ band: "high", label: "High" },
	{ band: "mid", label: "Mid" },
	{ band: "low", label: "Low" },
];

/** What each position of the echo's channel switch is called on its key. */
const CHANNEL_NAMES: Record<EffectChannel, string> = { one: "Ch 1", two: "Ch 2", master: "Master" };

/**
 * The mixer between the decks: per channel the trim, equaliser, filter, headphone cue, level and
 * fader, each strip numbered under its fader; the master's level, named over it; the crossfader
 * with its decks at its ends; and the echo.
 */
export function Mixer({ send }: { send: (control: Control) => void }) {
	const shortcutsShown = useContext(ShortcutsShown);
	const crossfader = usePerformValue((s) => s.crossfader, CENTRE);
	return (
		<section aria-label="Mixer" className="flex w-52 shrink-0 flex-col gap-1.5 px-3 py-2">
			<div className="flex flex-1 justify-between">
				<Channel deck="one" send={send} />
				{/*
				 * Level with the channels' meters, which start under their headphone keys, and named
				 * on the line that numbers the channels under their faders.
				 */}
				<div
					className={cn("flex flex-col items-center gap-1.5", shortcutsShown ? "pt-9.5" : "pt-7.5")}
				>
					<div className="flex flex-1 gap-0.5">
						<LevelMeter
							label="Master level, left"
							read={(s) => s.masterLevel[0]}
							className="h-full"
						/>
						<LevelMeter
							label="Master level, right"
							read={(s) => s.masterLevel[1]}
							className="h-full"
						/>
					</div>
					<span aria-hidden="true" className={cn(typeScale.figureCaption, "flex h-5 items-center")}>
						Master
					</span>
				</div>
				<Channel deck="two" send={send} />
			</div>
			<div {...tourTarget("crossfader")}>
				<div className="flex items-center gap-1.5">
					<CrossfaderEnd deck="one" />
					<Fader
						label="Crossfader"
						value={crossfader}
						rest={0.5}
						orientation="horizontal"
						onChange={(position) => send({ kind: "crossfader", position })}
						className="h-6 min-w-0 flex-1"
					/>
					<CrossfaderEnd deck="two" />
				</div>
				<CrossfaderShortcuts />
			</div>
			<Echo send={send} />
		</section>
	);
}

/**
 * The mixer cut to what is read at a glance: each channel's level, the master's, and the
 * crossfader. The controller does the rest.
 */
export function SlimMixer({ send }: { send: (control: Control) => void }) {
	const crossfader = usePerformValue((s) => s.crossfader, CENTRE);
	return (
		<section aria-label="Mixer" className="flex h-full w-32 shrink-0 flex-col gap-2 p-3">
			<div className="flex min-h-0 flex-1 justify-center gap-3">
				{(["one", "two"] as const).map((deck) => (
					<div key={deck} className="flex flex-col items-center gap-1.5">
						<LevelMeter
							label={`Level, channel ${deckNumber(deck)}`}
							read={(s) => s.decks[deckIndex(deck)].level}
							className="h-full"
						/>
						<ChannelNumber deck={deck} />
					</div>
				))}
				<div className="flex flex-col items-center gap-1.5">
					<div className="flex flex-1 gap-0.5">
						<LevelMeter
							label="Master level, left"
							read={(s) => s.masterLevel[0]}
							className="h-full"
						/>
						<LevelMeter
							label="Master level, right"
							read={(s) => s.masterLevel[1]}
							className="h-full"
						/>
					</div>
					<span aria-hidden="true" className={cn(typeScale.figureCaption, "flex h-5 items-center")}>
						Master
					</span>
				</div>
			</div>
			<Fader
				label="Crossfader"
				value={crossfader}
				rest={0.5}
				orientation="horizontal"
				onChange={(position) => send({ kind: "crossfader", position })}
				className="h-6 w-full"
			/>
			<CrossfaderShortcuts />
		</section>
	);
}

/** A deck's number, as its strip and the crossfader's end for it are named. */
function ChannelNumber({ deck }: { deck: DeckId }) {
	return (
		<span
			aria-hidden="true"
			className="grid size-5 shrink-0 place-items-center rounded-md bg-foreground/[0.07] font-mono font-semibold text-2xs tabular-nums"
		>
			{deckNumber(deck)}
		</span>
	);
}

/** The deck the crossfader turns to at this end. */
function CrossfaderEnd({ deck }: { deck: DeckId }) {
	return <ChannelNumber deck={deck} />;
}

/** The keys that move the crossfader, each under where it takes it: an end, or the centre. */
function CrossfaderShortcuts() {
	return (
		useContext(ShortcutsShown) && (
			<div className="flex justify-between">
				{(["crossfadeOne", "crossfadeCentre", "crossfadeTwo"] as const).map((shortcut) => (
					<span key={shortcut} className="flex w-5 justify-center">
						<ShortcutCap shortcut={shortcut} />
					</span>
				))}
			</div>
		)
	);
}

/** One channel's strip: its knobs beside its headphone cue, level and fader, numbered under it. */
function Channel({ deck, send }: { deck: DeckId; send: (control: Control) => void }) {
	const index = deckIndex(deck);
	const number = deckNumber(deck);
	const trim = usePerformValue((s) => s.decks[index].trim, CENTRE);
	const high = usePerformValue((s) => s.decks[index].equaliser.high, CENTRE);
	const mid = usePerformValue((s) => s.decks[index].equaliser.mid, CENTRE);
	const low = usePerformValue((s) => s.decks[index].equaliser.low, CENTRE);
	const filter = usePerformValue((s) => s.decks[index].filter, CENTRE);
	const fader = usePerformValue((s) => s.decks[index].fader, TOP);
	const headphones = usePerformValue((s) => s.decks[index].headphoneCue, false);
	const bands = { high, mid, low };
	return (
		<fieldset
			aria-label={`Channel ${number}`}
			className={cn("flex gap-1.5", deck === "two" && "flex-row-reverse")}
		>
			<div className="flex flex-col items-center gap-0.5">
				<Knob
					label={`Trim, channel ${number}`}
					hint={`Trim, channel ${number} (TRIM)`}
					caption="Trim"
					value={trim}
					onChange={(position) => send({ kind: "trim", deck, position })}
				/>
				{BANDS.map(({ band, label }) => (
					<Knob
						key={band}
						label={`${label}, channel ${number}`}
						hint={`${label}, channel ${number} (EQ ${label.toUpperCase()})`}
						caption={label}
						value={bands[band]}
						onChange={(position) => send({ kind: "equaliser", deck, band, position })}
					/>
				))}
				<Knob
					label={`Filter, channel ${number}`}
					hint={`Filter, channel ${number} (CFX)`}
					caption="Filter"
					value={filter}
					onChange={(position) => send({ kind: "filter", deck, position })}
				/>
			</div>
			<div className="flex flex-col items-center gap-1.5">
				<KeyGroup>
					<DeckKey
						label={`Headphone cue, channel ${number}`}
						hint={`Headphone cue, channel ${number} (CUE)`}
						shortcut={performShortcut(deck, "Headphones")}
						on={headphones}
						onPress={() => send({ kind: "headphoneCue", deck })}
					>
						<Headphones />
					</DeckKey>
				</KeyGroup>
				<div className={cn("flex flex-1 gap-1", deck === "two" && "flex-row-reverse")}>
					<LevelMeter
						label={`Level, channel ${number}`}
						read={(s) => s.decks[index].level}
						className="h-full"
					/>
					<Fader
						label={`Channel fader ${number}`}
						hint={`Channel fader ${number} (CHANNEL FADER)`}
						value={fader}
						rest={1}
						orientation="vertical"
						onChange={(position) => send({ kind: "channelFader", deck, position })}
						className="h-full w-6"
					/>
				</div>
				<ChannelNumber deck={deck} />
			</div>
		</fieldset>
	);
}

/**
 * The echo: on or off, how much of it, how long its repeats are in beats, and which channel, or
 * the master, it is on.
 */
function Echo({ send }: { send: (control: Control) => void }) {
	const on = usePerformValue((s) => s.effect.on, false);
	const depth = usePerformValue((s) => s.effect.depth, CENTRE);
	const beats = usePerformValue((s) => s.effect.beats, 1);
	const channel = usePerformValue((s) => s.effect.channel, "master");
	return (
		<fieldset aria-label="Echo" className="flex flex-col gap-1 border-hairline border-t pt-1.5">
			<div className="flex items-start justify-between gap-1.5">
				<KeyGroup>
					<DeckKey
						label="Echo"
						hint="Echo on or off (BEAT FX ON/OFF)"
						on={on}
						onPress={() => send({ kind: "effectToggle" })}
					>
						Echo
					</DeckKey>
				</KeyGroup>
				<Knob
					label="Echo depth"
					hint="Echo depth (LEVEL/DEPTH)"
					caption="Depth"
					centred={false}
					value={depth}
					onChange={(position) => send({ kind: "effectDepth", position })}
				/>
				<div className="flex flex-col items-center gap-0.5">
					<KeyGroup>
						<DeckKey
							label="Shorter echo"
							hint="Shorter echo (BEAT ◀)"
							onPress={() => send({ kind: "effectBeats", steps: -1 })}
							className="min-w-5 px-0"
						>
							<ChevronLeft />
						</DeckKey>
						<output
							aria-label="Echo beats"
							className="w-7 text-center font-mono text-xs tabular-nums"
						>
							{beatsLabel(beats)}
						</output>
						<DeckKey
							label="Longer echo"
							hint="Longer echo (BEAT ▶)"
							onPress={() => send({ kind: "effectBeats", steps: 1 })}
							className="min-w-5 px-0"
						>
							<ChevronRight />
						</DeckKey>
					</KeyGroup>
					<span aria-hidden="true" className="text-2xs text-muted-foreground leading-none">
						Beats
					</span>
				</div>
			</div>
			<KeyGroup label="Echo on" className="justify-between">
				{EFFECT_CHANNELS.map((option) => (
					<DeckKey
						key={option}
						on={channel === option}
						label={option === "master" ? "Master" : `Channel ${deckNumber(option)}`}
						hint={`Echo on ${option === "master" ? "the master" : `channel ${deckNumber(option)}`} (CH SELECT)`}
						onPress={() => send({ kind: "effectChannel", channel: option })}
						className="flex-1"
					>
						{CHANNEL_NAMES[option]}
					</DeckKey>
				))}
			</KeyGroup>
		</fieldset>
	);
}
