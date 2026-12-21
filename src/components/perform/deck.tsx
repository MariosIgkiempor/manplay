import { ChevronLeft, ChevronRight, Pause, Play, X } from "lucide-react";
import { type Ref, useEffect, useRef } from "react";
import { AlbumArt } from "#/components/album-art.tsx";
import { DeckKey, Fader, KeyGroup } from "#/components/perform/controls.tsx";
import { KeyChip } from "#/components/vinyl/key-chip.tsx";
import { WaveformDetail, WaveformSeek } from "#/components/waveform.tsx";
import { CENTRE, type Control, type DeckId, type LoopRegion, PADS, type Pad } from "#/lib/api.ts";
import { CUE_COLORS, type Cue, PAD_LETTERS } from "#/lib/cues.ts";
import { PAD, PAD_EMPTY, padTint } from "#/lib/deck-look.ts";
import { clock } from "#/lib/format.ts";
import {
	activeLoopBeats,
	BEAT_JUMP,
	BEAT_LOOPS,
	beatsLabel,
	deckCues,
	deckIndex,
	deckNumber,
	deckTimeAt,
	tempoPercent,
} from "#/lib/perform.ts";
import { sameItems, useDeckSample, usePerformValue } from "#/lib/perform-feed.ts";
import { useTrackCues, useTracks } from "#/lib/queries.ts";
import { useTrackAnalysis } from "#/lib/use-track-analysis.ts";
import { cn } from "#/lib/utils.ts";

const NO_CUES: readonly Cue[] = [];
const NO_HOT_CUES: (number | null)[] = PADS.map(() => null);

const sameLoop = (a: LoopRegion | null, b: LoopRegion | null) =>
	a === b ||
	(a !== null && b !== null && a.start === b.start && a.end === b.end && a.active === b.active);

/** A loop's beats to the nearest hundredth, so a beat loop's pad lights despite rounding. */
const roundedBeats = (beats: number | null) =>
	beats === null ? null : Math.round(beats * 100) / 100;

/** One deck's view of the reports: the parts it draws, each drawn again only when it changes. */
function useDeckState(deck: DeckId) {
	const index = deckIndex(deck);
	return {
		trackId: usePerformValue((s) => s.tracks[index], null),
		loaded: usePerformValue((s) => s.decks[index].loaded, false),
		playing: usePerformValue((s) => s.decks[index].playing, false),
		length: usePerformValue((s) => s.decks[index].length, 0),
		bpm: usePerformValue((s) => {
			const bpm = s.decks[index].bpm;
			return bpm === null ? null : Math.round(bpm * 10) / 10;
		}, null),
		tempo: usePerformValue((s) => s.decks[index].tempo, CENTRE),
		speed: usePerformValue((s) => tempoPercent(s.decks[index].speed), "0.0%"),
		sync: usePerformValue((s) => s.decks[index].sync, false),
		keyLock: usePerformValue((s) => s.decks[index].keyLock, false),
		cuePoint: usePerformValue((s) => s.decks[index].cuePoint, 0),
		// Drawn again when a stopped deck's place changes (a seek, a cue), which no frame shows.
		stoppedAt: usePerformValue(
			(s) => (s.decks[index].playing ? null : s.decks[index].position),
			null,
		),
		hotCues: usePerformValue((s) => s.decks[index].hotCues, NO_HOT_CUES, sameItems),
		loop: usePerformValue((s) => s.decks[index].loopRegion, null, sameLoop),
		loopBeats: usePerformValue((s) => roundedBeats(activeLoopBeats(s.decks[index])), null),
	};
}

type DeckState = ReturnType<typeof useDeckState>;

/** What every part of a deck is drawn from: its state, which deck it is, and how it sends. */
interface DeckParts {
	deck: DeckId;
	state: DeckState;
	send: (control: Control) => void;
}

/**
 * One deck: the song on it, its tempo and key, the scrolling waveform round the playhead and the
 * whole song under it, the transport, loops and the eight hot cue pads, and the tempo slider on
 * its outer edge.
 */
export function Deck({
	deck,
	error,
	send,
	sectionRef,
}: {
	deck: DeckId;
	/** Why the last song did not load, until the next one is asked for. */
	error: string | null;
	send: (control: Control) => void;
	sectionRef: Ref<HTMLElement>;
}) {
	const state = useDeckState(deck);
	const libraryCues = useTrackCues(state.trackId).data ?? NO_CUES;
	const sample = useDeckSample(deckIndex(deck));
	const playhead = () => {
		const now = sample();
		return now ? deckTimeAt(now, performance.now()) : 0;
	};
	const cues = deckCues(state, libraryCues);
	const parts = { deck, state, send };
	const number = deckNumber(deck);
	return (
		<section
			ref={sectionRef}
			aria-label={`Deck ${number}`}
			className={cn("flex h-full min-w-0 gap-3 p-3", deck === "two" && "flex-row-reverse")}
		>
			<Fader
				label={`Tempo, deck ${number}`}
				value={state.tempo}
				rest={0.5}
				orientation="vertical"
				disabled={!state.loaded}
				onChange={(position) => send({ kind: "tempo", deck, position })}
				className="w-6 self-stretch"
			/>
			<div className="flex min-w-0 flex-1 flex-col gap-2.5">
				<DeckHeader deck={deck} state={state} error={error} />
				<DeckWaveforms {...parts} playhead={playhead} cues={cues} />
				<DeckClock position={playhead} length={state.length} running={state.playing} />
				<TransportRow {...parts} />
				<LoopRow {...parts} />
				<HotCuePads
					deck={deck}
					hotCues={state.hotCues}
					cues={cues}
					disabled={!state.loaded}
					send={send}
				/>
			</div>
		</section>
	);
}

/** The deck's number, the song's cover, title and artist (or why it did not load), key and tempo. */
function DeckHeader({
	deck,
	state,
	error,
}: {
	deck: DeckId;
	state: DeckState;
	error: string | null;
}) {
	const track = useTracks().data?.find((candidate) => candidate.id === state.trackId) ?? null;
	return (
		<header className="flex min-w-0 items-center gap-2.5">
			<span
				aria-hidden="true"
				className="grid size-6 shrink-0 place-items-center rounded-md bg-muted font-mono font-semibold text-muted-foreground text-xs tabular-nums"
			>
				{deckNumber(deck)}
			</span>
			{/* A song landing on the deck rises into place. */}
			<div
				key={state.trackId ?? "none"}
				className="fold-in flex min-w-0 flex-1 items-center gap-2.5"
			>
				{track ? (
					<AlbumArt trackId={track.id} className="size-10 shrink-0 rounded-md" />
				) : (
					<span className="size-10 shrink-0 rounded-md bg-muted" />
				)}
				<div className="min-w-0 flex-1 leading-tight">
					<div className="truncate font-medium text-sm">{track?.title ?? ""}</div>
					{error === null ? (
						<div className="truncate text-muted-foreground text-xs">{track?.artist ?? ""}</div>
					) : (
						<div
							role="alert"
							className="fold-in line-clamp-2 text-2xs text-destructive leading-tight"
						>
							{error}
						</div>
					)}
				</div>
				{track?.key && <KeyChip musicalKey={track.key} />}
			</div>
			<div className="flex shrink-0 flex-col items-end gap-1 leading-none tabular-nums">
				<span className="font-mono font-semibold text-lg">
					{state.bpm === null ? "–" : state.bpm.toFixed(1)}
				</span>
				<span
					className={cn(
						"font-mono text-2xs",
						state.sync ? "text-primary" : "text-muted-foreground",
					)}
				>
					{state.speed}
				</span>
			</div>
		</header>
	);
}

/** The scrolling waveform round the playhead, and the whole song under it, pressed to seek. */
function DeckWaveforms({
	deck,
	state,
	send,
	playhead,
	cues,
}: DeckParts & { playhead: () => number; cues: readonly Cue[] }) {
	const analysis = useTrackAnalysis(state.trackId).data ?? null;
	const shown = analysis !== null && state.loaded;
	return (
		// The scrolling view takes the height the mixer beside it leaves, so the decks' rows line up
		// with its foot.
		<div className="flex min-h-0 flex-1 flex-col divide-y divide-hairline overflow-hidden rounded-lg border border-hairline bg-background/60">
			<div className="relative min-h-24 flex-1">
				{shown && (
					<WaveformDetail
						analysis={analysis}
						position={playhead}
						running={state.playing}
						cues={cues}
						loop={state.loop}
						className="absolute inset-0 h-full"
					/>
				)}
			</div>
			<div className="h-7 shrink-0">
				{shown && (
					<WaveformSeek
						analysis={analysis}
						position={playhead}
						running={state.playing}
						duration={state.length}
						disabled={false}
						cues={cues}
						loop={state.loop}
						onSeek={(seconds) => send({ kind: "seek", deck, position: seconds })}
						className="h-7"
					/>
				)}
			</div>
		</div>
	);
}

/** Cue and play, sync and key lock, and the beat jump. */
function TransportRow({ deck, state, send }: DeckParts) {
	const number = deckNumber(deck);
	const off = !state.loaded;
	const onCue = !state.playing && state.loaded && state.stoppedAt === state.cuePoint;
	return (
		<div className="flex flex-wrap items-center gap-1.5">
			<KeyGroup>
				<DeckKey
					label={`Cue, deck ${number}`}
					disabled={off}
					on={onCue}
					onPress={() => send({ kind: "cue", deck, button: "pressed" })}
					onRelease={() => send({ kind: "cue", deck, button: "released" })}
					className="w-12"
				>
					Cue
				</DeckKey>
				<DeckKey
					label={state.playing ? `Pause deck ${number}` : `Play deck ${number}`}
					on={state.playing}
					disabled={off}
					onPress={() => send({ kind: "play", deck })}
					className="w-12"
				>
					{state.playing ? <Pause /> : <Play />}
				</DeckKey>
			</KeyGroup>
			<KeyGroup>
				<DeckKey
					label={`Sync, deck ${number}`}
					on={state.sync}
					disabled={off}
					onPress={() => send({ kind: "sync", deck })}
				>
					Sync
				</DeckKey>
				<DeckKey
					label={`Key lock, deck ${number}`}
					on={state.keyLock}
					disabled={off}
					onPress={() => send({ kind: "keyLock", deck })}
				>
					Key
				</DeckKey>
			</KeyGroup>
			<KeyGroup className="ml-auto">
				<DeckKey
					label={`Back ${BEAT_JUMP} beats, deck ${number}`}
					disabled={off}
					onPress={() => send({ kind: "beatJump", deck, beats: -BEAT_JUMP })}
				>
					<ChevronLeft />
				</DeckKey>
				<DeckKey
					label={`On ${BEAT_JUMP} beats, deck ${number}`}
					disabled={off}
					onPress={() => send({ kind: "beatJump", deck, beats: BEAT_JUMP })}
				>
					<ChevronRight />
				</DeckKey>
			</KeyGroup>
		</div>
	);
}

/** Loop in and out, reloop or exit, halve and double, and the beat loops. */
function LoopRow({ deck, state, send }: DeckParts) {
	const number = deckNumber(deck);
	const off = !state.loaded;
	const looping = state.loop?.active ?? false;
	const noLoop = off || state.loop === null;
	return (
		<div className="flex flex-wrap items-center gap-1.5">
			<KeyGroup>
				<DeckKey
					label={`Loop in, deck ${number}`}
					disabled={off}
					onPress={() => send({ kind: "loopIn", deck })}
				>
					In
				</DeckKey>
				<DeckKey
					label={`Loop out, deck ${number}`}
					disabled={off}
					onPress={() => send({ kind: "loopOut", deck })}
				>
					Out
				</DeckKey>
				<DeckKey
					label={looping ? `Exit the loop, deck ${number}` : `Reloop, deck ${number}`}
					on={looping}
					disabled={noLoop}
					onPress={() => send({ kind: "loopToggle", deck })}
				>
					<span key={String(looping)} className="fold-in">
						{looping ? "Exit" : "Reloop"}
					</span>
				</DeckKey>
				<DeckKey
					label={`Halve the loop, deck ${number}`}
					disabled={noLoop}
					onPress={() => send({ kind: "loopHalve", deck })}
				>
					½
				</DeckKey>
				<DeckKey
					label={`Double the loop, deck ${number}`}
					disabled={noLoop}
					onPress={() => send({ kind: "loopDouble", deck })}
				>
					×2
				</DeckKey>
			</KeyGroup>
			<KeyGroup className="ml-auto">
				{BEAT_LOOPS.map((beats) => (
					<DeckKey
						key={beats}
						label={`Loop ${beatsLabel(beats)} beats, deck ${number}`}
						on={state.loopBeats === beats}
						disabled={off || state.bpm === null}
						onPress={() => send({ kind: "beatLoop", deck, beats })}
						className="min-w-5.5 px-0.5 font-mono"
					>
						{beatsLabel(beats)}
					</DeckKey>
				))}
			</KeyGroup>
		</div>
	);
}

/**
 * Time gone and time left, written each frame while the deck plays, without drawing the deck
 * again.
 */
function DeckClock({
	position,
	length,
	running,
}: {
	position: () => number;
	length: number;
	running: boolean;
}) {
	const gone = useRef<HTMLSpanElement>(null);
	const left = useRef<HTMLSpanElement>(null);
	const latest = useRef(position);
	latest.current = position;
	useEffect(() => {
		const write = () => {
			const time = latest.current();
			if (gone.current && left.current) {
				gone.current.textContent = tenths(time);
				left.current.textContent = `−${tenths(Math.max(0, length - time))}`;
			}
		};
		write();
		if (!running) {
			return;
		}
		let frame = requestAnimationFrame(function loop() {
			write();
			frame = requestAnimationFrame(loop);
		});
		return () => cancelAnimationFrame(frame);
	});
	return (
		<div className="flex items-baseline justify-between font-mono text-xs tabular-nums">
			<span ref={gone} role="timer" aria-label="Time gone" />
			<span ref={left} role="timer" aria-label="Time left" className="text-muted-foreground" />
		</div>
	);
}

/** m:ss.t, as a deck's display shows time. */
function tenths(seconds: number): string {
	return `${clock(seconds)}.${Math.floor((seconds % 1) * 10)}`;
}

/**
 * The eight hot cue pads: a set one lit in its colour (press to jump there, held on a stopped
 * deck to play from it), an empty one dark (press to set it where the song is). ⇧ and press, or
 * the cross on a set pad, clears it.
 */
function HotCuePads({
	deck,
	hotCues,
	cues,
	disabled,
	send,
}: {
	deck: DeckId;
	hotCues: readonly (number | null)[];
	cues: readonly Cue[];
	disabled: boolean;
	send: (control: Control) => void;
}) {
	return (
		<div className="grid grid-cols-8 gap-1.5">
			{PADS.map((pad) => (
				<HotCuePad
					key={pad}
					deck={deck}
					pad={pad}
					at={hotCues[pad] ?? null}
					color={cues.find((cue) => cue.slot === pad)?.color ?? null}
					disabled={disabled}
					send={send}
				/>
			))}
		</div>
	);
}

function HotCuePad({
	deck,
	pad,
	at,
	color,
	disabled,
	send,
}: {
	deck: DeckId;
	pad: Pad;
	at: number | null;
	color: string | null;
	disabled: boolean;
	send: (control: Control) => void;
}) {
	const letter = PAD_LETTERS[pad];
	const held = useRef(false);
	const release = () => {
		if (held.current) {
			held.current = false;
			send({ kind: "hotCue", deck, pad, button: "released" });
		}
	};
	const set = at !== null;
	const clear = () => send({ kind: "clearHotCue", deck, pad });
	return (
		<div className="group relative">
			<button
				type="button"
				disabled={disabled}
				data-lit={set ? "" : undefined}
				aria-label={`${set ? "Hot cue" : "Set hot cue"} ${letter}, deck ${deckNumber(deck)}`}
				data-hint={set ? `Hot cue ${letter} at ${clock(at)}` : `Set hot cue ${letter}`}
				onPointerDown={(e) => {
					if (e.button !== 0) {
						return;
					}
					if (e.shiftKey && set) {
						clear();
						return;
					}
					e.currentTarget.setPointerCapture(e.pointerId);
					held.current = true;
					send({ kind: "hotCue", deck, pad, button: "pressed" });
				}}
				onPointerUp={release}
				onPointerCancel={release}
				onKeyDown={(e) => {
					if ((e.key === "Enter" || e.key === " ") && !e.repeat) {
						e.preventDefault();
						held.current = true;
						send({ kind: "hotCue", deck, pad, button: "pressed" });
					}
				}}
				onKeyUp={(e) => {
					if (e.key === "Enter" || e.key === " ") {
						release();
					}
				}}
				className={cn(
					PAD,
					"lights-up w-full px-2 font-semibold text-xs",
					"outline-none focus-visible:ring-2 focus-visible:ring-ring/60 disabled:opacity-40",
					!set && PAD_EMPTY,
				)}
				style={set ? padTint(color ?? CUE_COLORS[0].hex) : undefined}
			>
				{letter}
			</button>
			{set && !disabled && (
				<button
					type="button"
					aria-label={`Clear hot cue ${letter}, deck ${deckNumber(deck)}`}
					data-hint={`Clear hot cue ${letter} (⇧ and press)`}
					onClick={clear}
					className="absolute top-1/2 right-1 grid size-5 -translate-y-1/2 place-items-center rounded-md text-foreground/60 opacity-0 outline-none transition-opacity hover:bg-foreground/10 hover:text-foreground focus-visible:opacity-100 group-hover:opacity-100 [&_svg]:size-3"
				>
					<X />
				</button>
			)}
		</div>
	);
}
