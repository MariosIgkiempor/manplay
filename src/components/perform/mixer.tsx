import { ChevronLeft, ChevronRight, Headphones } from "lucide-react";
import { DeckKey, Fader, Knob, LevelMeter } from "#/components/perform/controls.tsx";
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
import { cn } from "#/lib/utils.ts";

const BANDS: readonly { band: Band; short: string; label: string }[] = [
	{ band: "high", short: "Hi", label: "High" },
	{ band: "mid", short: "Mid", label: "Mid" },
	{ band: "low", short: "Low", label: "Low" },
];

const CHANNEL_NAMES: Record<EffectChannel, string> = { one: "1", two: "2", master: "M" };

/**
 * The mixer between the decks: per channel the trim, equaliser, filter, headphone cue, level and
 * fader; the master's level; the crossfader; and the echo.
 */
export function Mixer({ send }: { send: (control: Control) => void }) {
	const crossfader = usePerformValue((s) => s.crossfader, CENTRE);
	return (
		<section aria-label="Mixer" className="flex w-52 shrink-0 flex-col gap-2 px-2 py-2.5">
			<div className="flex flex-1 justify-between">
				<Channel deck="one" send={send} />
				<div className="flex flex-col items-center gap-1 pt-7.5 pb-0.5">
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
					<span
						aria-hidden="true"
						className="font-medium text-[0.625rem] text-neutral-400 uppercase"
					>
						Mst
					</span>
				</div>
				<Channel deck="two" send={send} />
			</div>
			<Fader
				label="Crossfader"
				value={crossfader}
				rest={0.5}
				orientation="horizontal"
				onChange={(position) => send({ kind: "crossfader", position })}
				className="h-7 w-full"
				marks={<span className="absolute inset-y-1 left-1/2 w-px bg-white/25" aria-hidden="true" />}
			/>
			<Echo send={send} />
		</section>
	);
}

/** One channel's strip: its knobs over its headphone cue, level and fader. */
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
			className={cn("flex gap-1", deck === "two" && "flex-row-reverse")}
		>
			<div className="flex flex-col items-center gap-1">
				<Knob
					label={`Trim, channel ${number}`}
					short="Trim"
					size="sm"
					value={trim}
					onChange={(position) => send({ kind: "trim", deck, position })}
				/>
				{BANDS.map(({ band, short, label }) => (
					<Knob
						key={band}
						label={`${label}, channel ${number}`}
						short={short}
						value={bands[band]}
						onChange={(position) => send({ kind: "equaliser", deck, band, position })}
					/>
				))}
				<Knob
					label={`Filter, channel ${number}`}
					short="Filter"
					value={filter}
					tint="#38bdf8"
					onChange={(position) => send({ kind: "filter", deck, position })}
				/>
			</div>
			<div className="flex flex-col items-center gap-1.5">
				<DeckKey
					label={`Headphone cue, channel ${number}`}
					tone="cue"
					on={headphones}
					onPress={() => send({ kind: "headphoneCue", deck })}
					className="h-6 w-full"
				>
					<Headphones />
				</DeckKey>
				<div className={cn("flex flex-1 gap-1", deck === "two" && "flex-row-reverse")}>
					<LevelMeter
						label={`Level, channel ${number}`}
						read={(s) => s.decks[index].level}
						className="h-full"
					/>
					<Fader
						label={`Channel fader ${number}`}
						value={fader}
						rest={1}
						orientation="vertical"
						onChange={(position) => send({ kind: "channelFader", deck, position })}
						className="h-full w-6"
					/>
				</div>
			</div>
		</fieldset>
	);
}

/** The echo: on or off, how much of it, how long its repeats are, and which channel has it. */
function Echo({ send }: { send: (control: Control) => void }) {
	const on = usePerformValue((s) => s.effect.on, false);
	const depth = usePerformValue((s) => s.effect.depth, CENTRE);
	const beats = usePerformValue((s) => s.effect.beats, 1);
	const channel = usePerformValue((s) => s.effect.channel, "master");
	return (
		<fieldset aria-label="Echo" className="flex items-center gap-1.5 border-white/10 border-t pt-2">
			<DeckKey label="Echo" on={on} onPress={() => send({ kind: "effectToggle" })}>
				ECHO
			</DeckKey>
			<Knob
				label="Echo depth"
				short="Depth"
				size="sm"
				centred={false}
				value={depth}
				onChange={(position) => send({ kind: "effectDepth", position })}
			/>
			<div className="flex items-center">
				<DeckKey
					label="Shorter echo"
					onPress={() => send({ kind: "effectBeats", steps: -1 })}
					className="min-w-5 border-0 bg-transparent px-0"
				>
					<ChevronLeft />
				</DeckKey>
				<output
					aria-label="Echo beats"
					className="w-7 text-center font-mono text-neutral-200 text-xs tabular-nums"
				>
					{beatsLabel(beats)}
				</output>
				<DeckKey
					label="Longer echo"
					onPress={() => send({ kind: "effectBeats", steps: 1 })}
					className="min-w-5 border-0 bg-transparent px-0"
				>
					<ChevronRight />
				</DeckKey>
			</div>
			<fieldset aria-label="Echo on" className="ml-auto flex rounded-md bg-white/5">
				{EFFECT_CHANNELS.map((option) => (
					<button
						key={option}
						type="button"
						aria-pressed={channel === option}
						aria-label={option === "master" ? "Master" : `Channel ${CHANNEL_NAMES[option]}`}
						onClick={() => send({ kind: "effectChannel", channel: option })}
						className={cn(
							"h-6 w-5 rounded-md font-semibold text-[0.625rem] outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring/60",
							channel === option
								? "bg-white/15 text-neutral-50"
								: "text-neutral-400 hover:text-neutral-100",
						)}
					>
						{CHANNEL_NAMES[option]}
					</button>
				))}
			</fieldset>
		</fieldset>
	);
}
