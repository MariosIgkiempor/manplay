import { ChevronLeft, ChevronRight, Headphones } from "lucide-react";
import { DeckKey, Fader, KeyGroup, Knob, LevelMeter } from "#/components/perform/controls.tsx";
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

const BANDS: readonly { band: Band; label: string }[] = [
	{ band: "high", label: "High" },
	{ band: "mid", label: "Mid" },
	{ band: "low", label: "Low" },
];

const CHANNEL_NAMES: Record<EffectChannel, string> = { one: "1", two: "2", master: "M" };

/**
 * The mixer between the decks: per channel the trim, equaliser, filter, headphone cue, level and
 * fader; the master's level; the crossfader; and the echo.
 */
export function Mixer({ send }: { send: (control: Control) => void }) {
	const crossfader = usePerformValue((s) => s.crossfader, CENTRE);
	return (
		<section aria-label="Mixer" className="flex w-52 shrink-0 flex-col gap-2 p-3">
			<div className="flex flex-1 justify-between">
				<Channel deck="one" send={send} />
				{/* Level with the channels' meters, which start under their headphone keys. */}
				<div className="flex gap-0.5 pt-10.5 pb-1.5">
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
				<Channel deck="two" send={send} />
			</div>
			<Fader
				label="Crossfader"
				value={crossfader}
				rest={0.5}
				orientation="horizontal"
				onChange={(position) => send({ kind: "crossfader", position })}
				className="h-7 w-full"
			/>
			<Echo send={send} />
		</section>
	);
}

/** One channel's strip: its knobs beside its headphone cue, level and fader. */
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
			<div className="flex flex-col items-center gap-1">
				<Knob
					label={`Trim, channel ${number}`}
					caption="Trim"
					value={trim}
					onChange={(position) => send({ kind: "trim", deck, position })}
				/>
				{BANDS.map(({ band, label }) => (
					<Knob
						key={band}
						label={`${label}, channel ${number}`}
						caption={label}
						value={bands[band]}
						onChange={(position) => send({ kind: "equaliser", deck, band, position })}
					/>
				))}
				<Knob
					label={`Filter, channel ${number}`}
					caption="Filter"
					value={filter}
					onChange={(position) => send({ kind: "filter", deck, position })}
				/>
			</div>
			<div className="flex flex-col items-center gap-1.5">
				<KeyGroup>
					<DeckKey
						label={`Headphone cue, channel ${number}`}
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
		<fieldset
			aria-label="Echo"
			className="flex items-center justify-between gap-1.5 border-hairline border-t pt-2"
		>
			<KeyGroup>
				<DeckKey label="Echo" on={on} onPress={() => send({ kind: "effectToggle" })}>
					Echo
				</DeckKey>
			</KeyGroup>
			<Knob
				label="Echo depth"
				caption="Depth"
				centred={false}
				value={depth}
				onChange={(position) => send({ kind: "effectDepth", position })}
			/>
			<div className="flex flex-col items-center gap-1.5">
				<KeyGroup>
					<DeckKey
						label="Shorter echo"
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
						onPress={() => send({ kind: "effectBeats", steps: 1 })}
						className="min-w-5 px-0"
					>
						<ChevronRight />
					</DeckKey>
				</KeyGroup>
				<KeyGroup label="Echo on">
					{EFFECT_CHANNELS.map((option) => (
						<DeckKey
							key={option}
							on={channel === option}
							label={option === "master" ? "Master" : `Channel ${CHANNEL_NAMES[option]}`}
							onPress={() => send({ kind: "effectChannel", channel: option })}
							className="min-w-6 px-0 font-mono"
						>
							{CHANNEL_NAMES[option]}
						</DeckKey>
					))}
				</KeyGroup>
			</div>
		</fieldset>
	);
}
