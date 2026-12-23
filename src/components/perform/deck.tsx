import { useQueryClient } from "@tanstack/react-query";
import {
	ChevronLeft,
	ChevronRight,
	CircleAlert,
	Headphones,
	Lock,
	Pause,
	Play,
	X,
} from "lucide-react";
import {
	type ReactNode,
	type RefObject,
	useContext,
	useEffect,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import { AlbumArt } from "#/components/album-art.tsx";
import { DeckKey, Fader, KeyGroup } from "#/components/perform/controls.tsx";
import { ShortcutCap, ShortcutsShown } from "#/components/perform/shortcut-cap.tsx";
import { DeckTurntable } from "#/components/perform/turntable.tsx";
import { KeyChip } from "#/components/vinyl/key-chip.tsx";
import { WaveformDetail, WaveformSeek } from "#/components/waveform.tsx";
import { CENTRE, type Control, type DeckId, type LoopRegion, PADS, type Pad } from "#/lib/api.ts";
import { CUE_COLORS, type Cue, PAD_LETTERS } from "#/lib/cues.ts";
import { PAD, PAD_EMPTY, padTint } from "#/lib/deck-look.ts";
import { clock } from "#/lib/format.ts";
import {
	activeLoopBeats,
	audibleOnMaster,
	BEAT_JUMP,
	BEAT_LOOPS,
	beatsLabel,
	deckCues,
	deckIndex,
	deckNumber,
	deckTimeAt,
	recordHand,
	tempoPercent,
} from "#/lib/perform.ts";
import { sameItems, useDeckSample, usePerformValue } from "#/lib/perform-feed.ts";
import { detailLook, type PerformView, zoomSeconds } from "#/lib/perform-view.ts";
import { cuesKey, useTrackCues, useTracks } from "#/lib/queries.ts";
import { type PerformDeckAction, performShortcut } from "#/lib/shortcuts.ts";
import { typeScale } from "#/lib/type-scale.ts";
import { keyHint, useShortcutLabel } from "#/lib/use-shortcuts.ts";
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
		moving: usePerformValue((s) => s.decks[index].moving !== 0, false),
		scratching: usePerformValue((s) => s.decks[index].scratching, false),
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
		// Drawn again when a still deck's place changes (a seek, a cue), which no frame shows.
		stoppedAt: usePerformValue(
			(s) => (s.decks[index].moving === 0 ? s.decks[index].position : null),
			null,
		),
		hotCues: usePerformValue((s) => s.decks[index].hotCues, NO_HOT_CUES, sameItems),
		loop: usePerformValue((s) => s.decks[index].loopRegion, null, sameLoop),
		loopBeats: usePerformValue((s) => roundedBeats(activeLoopBeats(s.decks[index])), null),
	};
}

type DeckState = ReturnType<typeof useDeckState>;

/**
 * The song's cues as the library has them, read again each time the library takes hot cues set
 * on a deck, so a pad shows the name and colour it has now.
 */
function useLibraryCues(trackId: number | null): readonly Cue[] {
	const kept = usePerformValue((s) => s.hotCuesKept, 0);
	const queryClient = useQueryClient();
	const keptBefore = useRef(kept);
	useEffect(() => {
		if (kept === keptBefore.current) {
			return;
		}
		keptBefore.current = kept;
		if (trackId !== null) {
			void queryClient.invalidateQueries({ queryKey: cuesKey(trackId) });
		}
	}, [kept, trackId, queryClient]);
	return useTrackCues(trackId).data ?? NO_CUES;
}

/** What every part of a deck is drawn from: its state, which deck it is, and how it sends. */
interface DeckParts {
	deck: DeckId;
	state: DeckState;
	send: (control: Control) => void;
}

/**
 * How wide a deck must be to lay its keys out in two rows, the beat jump beside Cue and Play, and
 * to show the song's cover and its figures' names. A narrower one takes the beat jump down beside
 * the beat loops and draws its keys closer.
 */
const WIDE_DECK: Pixels = 396;

type Pixels = number;

/** Whether `ref`'s element is at least `wide` across, measured again as it is resized. */
function useWide(ref: RefObject<HTMLElement | null>, wide: Pixels): boolean {
	const [isWide, setWide] = useState(true);
	useLayoutEffect(() => {
		const element = ref.current;
		if (!element) {
			return;
		}
		const measure = () => setWide(element.clientWidth >= wide);
		measure();
		const observer = new ResizeObserver(measure);
		observer.observe(element);
		return () => observer.disconnect();
	}, [ref, wide]);
	return isWide;
}

/** A deck's song as its parts draw it: its state, its cues, and where it is this instant. */
function useDeckSong(deck: DeckId) {
	const state = useDeckState(deck);
	const libraryCues = useLibraryCues(state.trackId);
	const sample = useDeckSample(deckIndex(deck));
	const playhead = () => {
		const now = sample();
		return now ? deckTimeAt(now, performance.now()) : 0;
	};
	const speed = () => sample()?.deck.moving ?? 0;
	return { state, cues: deckCues(state, libraryCues), playhead, speed };
}

/**
 * One deck: the song on it, its key and tempo, its picture (the scrolling waveform round the
 * playhead, or a turntable) and the whole song under it, then as many of its controls as the
 * view asks for: all of them with the tempo slider on its outer edge, one row of the ones looked
 * at most, or none, for a deck played from the controller alone.
 */
export function Deck({
	deck,
	error,
	send,
	sectionRef,
	view,
}: {
	deck: DeckId;
	view: PerformView;
	/** Why the last song did not load, until the next one is asked for. */
	error: string | null;
	send: (control: Control) => void;
	sectionRef: RefObject<HTMLElement | null>;
}) {
	const { state, cues, playhead, speed } = useDeckSong(deck);
	const parts = { deck, state, send };
	const wide = useWide(sectionRef, WIDE_DECK);
	const full = view.controls === "full";
	return (
		<section
			ref={sectionRef}
			aria-label={`Deck ${deckNumber(deck)}`}
			className={cn(
				"flex h-full min-w-0 py-2",
				wide ? "gap-2.5 px-3" : "gap-2 px-2",
				deck === "two" && "flex-row-reverse",
			)}
		>
			{full && <TempoSlider {...parts} wide={wide} />}
			<div className={cn("flex min-w-0 flex-1 flex-col gap-1.5")}>
				<DeckHeader deck={deck} state={state} wide={wide}>
					{/* Without the tempo slider, the change of speed it showed is a figure here. */}
					{!full && <Pitch state={state} captioned={wide} />}
				</DeckHeader>
				<DeckPicture
					{...parts}
					playhead={playhead}
					speed={speed}
					cues={cues}
					error={error}
					view={view}
				/>
				<DeckClock position={playhead} length={state.length} running={state.moving} />
				<DeckKeys {...parts} amount={view.controls} wide={wide} cues={cues} />
			</div>
		</section>
	);
}

/** The deck's keys and pads, as many as `amount` says. */
function DeckKeys({
	amount,
	wide,
	cues,
	...parts
}: DeckParts & { amount: PerformView["controls"]; wide: boolean; cues: readonly Cue[] }) {
	if (amount === "none") {
		return null;
	}
	const { deck, state, send } = parts;
	const pads = (className: string) => (
		<HotCuePads
			deck={deck}
			hotCues={state.hotCues}
			cues={cues}
			disabled={!state.loaded}
			send={send}
			className={className}
		/>
	);
	if (amount === "slim") {
		return (
			<div className="flex items-center gap-1.5">
				<TransportKeys {...parts} />
				<SyncKeys {...parts} wide={false} />
				<div className="min-w-0 flex-1">{pads("gap-1")}</div>
			</div>
		);
	}
	return (
		<>
			<DeckControls {...parts} wide={wide} />
			{pads("gap-1.5")}
		</>
	);
}

/** How far the tempo slider reaches each way, as the engine's (`perform/transport.rs`). */
const TEMPO_RANGE = "±8%";

/** The tempo slider on the deck's outer edge, named, with the change of speed it makes under it. */
function TempoSlider({ deck, state, send, wide }: DeckParts & { wide: boolean }) {
	const number = deckNumber(deck);
	return (
		<div className={cn("flex shrink-0 flex-col items-center gap-1.5", wide ? "w-9" : "w-8")}>
			<span aria-hidden="true" className={cn(typeScale.figureCaption, "leading-none")}>
				Tempo
			</span>
			<Fader
				label={`Tempo, deck ${number}`}
				hint={`Tempo, deck ${number}: ${TEMPO_RANGE} (TEMPO)`}
				value={state.tempo}
				rest={0.5}
				orientation="vertical"
				disabled={!state.loaded}
				onChange={(position) => send({ kind: "tempo", deck, position })}
				className="w-6 flex-1"
			/>
			<span
				className={cn(
					"font-mono text-2xs tabular-nums leading-none",
					state.sync ? "text-primary" : "text-muted-foreground",
				)}
			>
				{state.speed}
			</span>
		</div>
	);
}

/**
 * The deck's number, the song's cover, title and artist, and its key and tempo as figures. The
 * number is lit while the room hears the deck, tinted while it plays unheard, and carries
 * headphones while it is cued in them.
 */
function DeckHeader({
	deck,
	state,
	wide,
	children,
}: {
	deck: DeckId;
	state: DeckState;
	wide: boolean;
	/** More figures, after the key and the tempo. */
	children?: ReactNode;
}) {
	const track = useTracks().data?.find((candidate) => candidate.id === state.trackId) ?? null;
	const key = track?.key ? (
		<KeyChip musicalKey={track.key} />
	) : (
		<span className="font-mono text-muted-foreground text-sm leading-none">–</span>
	);
	const bpm = (
		<span className="font-mono font-semibold text-lg tabular-nums leading-none">
			{state.bpm === null ? "–" : state.bpm.toFixed(1)}
		</span>
	);
	return (
		<header className={cn("flex min-w-0 items-center", wide ? "gap-2.5" : "gap-2")}>
			<DeckBadge deck={deck} playing={state.playing} />
			{/* A song landing on the deck rises into place. */}
			<div
				key={state.trackId ?? "none"}
				className="fold-in flex min-w-0 flex-1 items-center gap-2.5"
			>
				{wide &&
					(track ? (
						<AlbumArt trackId={track.id} className="size-10 shrink-0 rounded-md" />
					) : (
						<span className="size-10 shrink-0 rounded-md bg-muted" />
					))}
				<div className="min-w-0 flex-1 leading-tight">
					<div className="truncate font-semibold text-sm">{track?.title ?? ""}</div>
					<div className="truncate text-muted-foreground text-xs">{track?.artist ?? ""}</div>
				</div>
			</div>
			{wide ? (
				<>
					<Figure caption="Key">{key}</Figure>
					<Figure caption="BPM">{bpm}</Figure>
					{children}
				</>
			) : (
				// A narrow deck stacks them, uncaptioned: the key's chip and the tempo read as they are.
				<div className="flex shrink-0 flex-col items-end gap-1">
					{key}
					{bpm}
					{children}
				</div>
			)}
		</header>
	);
}

/** The change of speed the tempo slider makes, lit while the deck is synced. */
function Pitch({ state, captioned }: { state: DeckState; captioned: boolean }) {
	const figure = (
		<span
			className={cn(
				"font-mono text-sm tabular-nums leading-none",
				state.sync ? "text-primary" : "text-muted-foreground",
			)}
		>
			{state.speed}
		</span>
	);
	return captioned ? <Figure caption="Pitch">{figure}</Figure> : figure;
}

/** A deck's figure (its key, its tempo) with its name in small capitals under it. */
function Figure({ caption, children }: { caption: string; children: ReactNode }) {
	return (
		<div className="flex shrink-0 flex-col items-end gap-1">
			{children}
			<span aria-hidden="true" className={cn(typeScale.figureCaption, "leading-none")}>
				{caption}
			</span>
		</div>
	);
}

/** Which deck this is, and how it stands: heard by the room, playing unheard, or stopped. */
function DeckBadge({ deck, playing }: { deck: DeckId; playing: boolean }) {
	const index = deckIndex(deck);
	const live = usePerformValue((s) => audibleOnMaster(s, deck), false);
	const cued = usePerformValue((s) => s.decks[index].headphoneCue, false);
	const number = deckNumber(deck);
	const standing = live ? "on the master" : playing ? "playing, not on the master" : "stopped";
	return (
		<span
			role="img"
			aria-label={`Deck ${number}, ${standing}${cued ? ", in the headphones" : ""}`}
			data-hint={`Deck ${number}: ${standing}${cued ? ", in the headphones" : ""}`}
			className={cn(
				"relative grid size-8 shrink-0 place-items-center rounded-lg font-bold font-mono text-base tabular-nums transition-colors",
				live && "bg-primary text-primary-foreground",
				!live && playing && "bg-primary/15 text-primary-ink",
				!(live || playing) && "bg-foreground/[0.07] text-foreground",
			)}
		>
			{number}
			{cued && (
				<span className="lights-up -right-1.5 -bottom-1.5 absolute grid size-4 place-items-center rounded-full bg-card text-primary shadow-sm ring-1 ring-hairline [&_svg]:size-2.5">
					<Headphones />
				</span>
			)}
		</span>
	);
}

/**
 * How tall a deck's picture is at least, by what it is and how much room the controls leave it.
 * With every control shown it takes the height the mixer beside it leaves, so the decks' rows
 * line up with the mixer's foot.
 */
const PICTURE_HEIGHT: Record<"beside" | "turntable", Record<PerformView["controls"], string>> = {
	beside: {
		full: "min-h-16",
		slim: "min-h-32",
		none: "min-h-44",
	},
	turntable: {
		full: "min-h-44 [@media(max-height:700px)]:min-h-28",
		slim: "min-h-56 [@media(max-height:700px)]:min-h-32",
		none: "min-h-56 [@media(max-height:700px)]:min-h-32",
	},
};

/**
 * The deck's picture of its song (the scrolling waveform round the playhead, or a turntable) and
 * the whole song under it, pressed to seek. With the waveforms stacked across the page, only the
 * whole song is here. Why the last song did not load is laid over its top, so the deck does not
 * move when it appears.
 */
function DeckPicture({
	deck,
	state,
	send,
	playhead,
	speed,
	cues,
	error,
	view,
}: DeckParts & {
	playhead: () => number;
	speed: () => number;
	cues: readonly Cue[];
	error: string | null;
	view: PerformView;
}) {
	const analysis = useTrackAnalysis(state.trackId).data ?? null;
	const shown = analysis !== null && state.loaded;
	const stacked = view.layout === "stacked";
	const hand = useMemo(() => recordHand(deck, send), [deck, send]);
	return (
		<div
			className={cn(
				"relative flex flex-1 flex-col divide-y divide-hairline overflow-hidden rounded-lg border border-hairline bg-background/60",
				stacked ? "min-h-12" : "min-h-0",
			)}
		>
			{view.layout !== "stacked" && (
				<div className={cn("relative flex-1", PICTURE_HEIGHT[view.layout][view.controls])}>
					{view.layout === "turntable" && (
						<DeckTurntable
							trackId={state.loaded ? state.trackId : null}
							playing={state.playing}
							position={playhead}
							moving={state.moving}
							scratching={state.scratching}
							hand={state.loaded ? hand : undefined}
							length={state.length}
							cues={cues}
						/>
					)}
					{view.layout === "beside" && shown && (
						<WaveformDetail
							analysis={analysis}
							position={playhead}
							speed={speed}
							running={state.moving}
							hand={hand}
							cues={cues}
							loop={state.loop}
							look={detailLook(view)}
							window={zoomSeconds(view)}
							className="absolute inset-0 h-full"
						/>
					)}
				</div>
			)}
			<div className={cn(stacked ? "min-h-12 flex-1" : "h-6 shrink-0")}>
				{shown && (
					<WaveformSeek
						analysis={analysis}
						position={playhead}
						speed={speed}
						running={state.moving}
						duration={state.length}
						disabled={false}
						cues={cues}
						loop={state.loop}
						hand={{
							hold: () => send({ kind: "jogTouch", deck, button: "pressed" }),
							moveTo: (seconds) => send({ kind: "seek", deck, position: seconds }),
							letGo: () => send({ kind: "jogTouch", deck, button: "released" }),
						}}
						className={stacked ? "h-full" : "h-6"}
					/>
				)}
			</div>
			{error !== null && (
				<div
					role="alert"
					className="fold-in absolute inset-x-0 top-0 flex items-start gap-1.5 bg-card/95 px-2 py-1.5 text-destructive text-xs leading-snug shadow-sm [&_svg]:mt-px [&_svg]:size-3.5 [&_svg]:shrink-0"
				>
					<CircleAlert />
					<span className="line-clamp-2">{error}</span>
				</div>
			)}
		</div>
	);
}

/**
 * The deck's keys in named groups: Cue and Play, Sync and Key lock, the beat jump, the loop and
 * the beat loops. A narrow deck takes the beat jump down beside the beat loops.
 */
function DeckControls({ wide, ...parts }: DeckParts & { wide: boolean }) {
	const jump = <BeatJumpKeys {...parts} />;
	return (
		<div className="flex flex-col gap-1.5">
			<div className="flex items-end justify-between gap-1.5">
				<div className="flex gap-1.5">
					<TransportKeys {...parts} />
					<SyncKeys {...parts} wide={wide} />
				</div>
				{wide && jump}
			</div>
			<div className="flex items-end justify-between gap-1.5">
				<LoopKeys {...parts} wide={wide} />
				{wide && <BeatLoops {...parts} wide={wide} />}
			</div>
			{!wide && (
				<div className="flex items-end justify-between gap-1.5">
					<BeatLoops {...parts} wide={wide} />
					{jump}
				</div>
			)}
		</div>
	);
}

/**
 * One deck's scrolling waveform on its own, for the waveforms stacked across the top of the
 * page: the deck's number at its start, the picture filling the rest.
 */
export function StackedWave({
	deck,
	view,
	send,
}: {
	deck: DeckId;
	view: PerformView;
	send: (control: Control) => void;
}) {
	const hand = useMemo(() => recordHand(deck, send), [deck, send]);
	const { state, cues, playhead, speed } = useDeckSong(deck);
	const analysis = useTrackAnalysis(state.trackId).data ?? null;
	return (
		<div className="flex min-h-0 flex-1 items-stretch">
			<span
				aria-hidden="true"
				className="grid w-7 shrink-0 place-items-center font-bold font-mono text-muted-foreground text-xs"
			>
				{deckNumber(deck)}
			</span>
			<div className="relative min-w-0 flex-1">
				{analysis !== null && state.loaded && (
					<WaveformDetail
						analysis={analysis}
						position={playhead}
						speed={speed}
						running={state.moving}
						hand={hand}
						cues={cues}
						loop={state.loop}
						look={detailLook(view)}
						window={zoomSeconds(view)}
						className="absolute inset-0 h-full"
					/>
				)}
			</div>
		</div>
	);
}

/** Cue and play. */
function TransportKeys({ deck, state, send }: DeckParts) {
	const number = deckNumber(deck);
	const off = !state.loaded;
	const onCue = !state.playing && state.loaded && state.stoppedAt === state.cuePoint;
	return (
		<KeyGroup>
			<DeckKey
				label={`Cue, deck ${number}`}
				hint={`Cue, deck ${number} (CUE)`}
				shortcut={performShortcut(deck, "Cue")}
				disabled={off}
				on={onCue}
				onPress={() => send({ kind: "cue", deck, button: "pressed" })}
				onRelease={() => send({ kind: "cue", deck, button: "released" })}
				className="w-11"
			>
				Cue
			</DeckKey>
			<DeckKey
				label={state.playing ? `Pause deck ${number}` : `Play deck ${number}`}
				hint={`${state.playing ? "Pause" : "Play"} deck ${number} (PLAY/PAUSE)`}
				shortcut={performShortcut(deck, "Play")}
				on={state.playing}
				disabled={off}
				onPress={() => send({ kind: "play", deck })}
				tour={`deck-${deck}-play`}
				className="w-11"
			>
				{state.playing ? <Pause /> : <Play />}
			</DeckKey>
		</KeyGroup>
	);
}

/** Sync and key lock; a narrow deck shows key lock by its lock alone. */
function SyncKeys({ deck, state, send, wide }: DeckParts & { wide: boolean }) {
	const number = deckNumber(deck);
	const off = !state.loaded;
	return (
		<KeyGroup>
			<DeckKey
				label={`Sync, deck ${number}`}
				hint={`Sync, deck ${number} (BEAT SYNC)`}
				shortcut={performShortcut(deck, "Sync")}
				on={state.sync}
				disabled={off}
				onPress={() => send({ kind: "sync", deck })}
				tour={deck === "two" ? "deck-two-sync" : undefined}
			>
				Sync
			</DeckKey>
			<DeckKey
				label={`Key lock, deck ${number}`}
				hint={`Key lock, deck ${number}: the key stays as the tempo changes (SHIFT + BEAT SYNC)`}
				shortcut={performShortcut(deck, "KeyLock")}
				on={state.keyLock}
				disabled={off}
				onPress={() => send({ kind: "keyLock", deck })}
			>
				<Lock />
				{wide && "Key"}
			</DeckKey>
		</KeyGroup>
	);
}

/** Back and on by the beat jump's beats. */
function BeatJumpKeys({ deck, state, send }: DeckParts) {
	const nudgeBack = useShortcutLabel(performShortcut(deck, "NudgeBack"));
	const nudgeOn = useShortcutLabel(performShortcut(deck, "NudgeOn"));
	const number = deckNumber(deck);
	const off = !state.loaded;
	return (
		<KeyGroup>
			<DeckKey
				label={`Back ${BEAT_JUMP} beats, deck ${number}`}
				hint={`Back ${BEAT_JUMP} beats${nudgeBack === null ? "" : `, ${nudgeBack} to nudge`} (SHIFT + ◀ CUE/LOOP CALL)`}
				shortcut={performShortcut(deck, "JumpBack")}
				disabled={off}
				onPress={() => send({ kind: "beatJump", deck, beats: -BEAT_JUMP })}
			>
				<ChevronLeft />
			</DeckKey>
			<DeckKey
				label={`On ${BEAT_JUMP} beats, deck ${number}`}
				hint={`On ${BEAT_JUMP} beats${nudgeOn === null ? "" : `, ${nudgeOn} to nudge`} (SHIFT + CUE/LOOP CALL ▶)`}
				shortcut={performShortcut(deck, "JumpOn")}
				disabled={off}
				onPress={() => send({ kind: "beatJump", deck, beats: BEAT_JUMP })}
			>
				<ChevronRight />
			</DeckKey>
		</KeyGroup>
	);
}

/** Loop in and out, reloop or exit, halve and double. */
function LoopKeys({ deck, state, send, wide }: DeckParts & { wide: boolean }) {
	const number = deckNumber(deck);
	const off = !state.loaded;
	const looping = state.loop?.active ?? false;
	const noLoop = off || state.loop === null;
	// A narrow deck draws its loop keys closer, so all five fit across it.
	const fit = wide ? "" : "px-1";
	return (
		<KeyGroup>
			<DeckKey
				label={`Loop in, deck ${number}`}
				hint={`Loop in, deck ${number} (LOOP IN)`}
				disabled={off}
				onPress={() => send({ kind: "loopIn", deck })}
				className={fit}
			>
				In
			</DeckKey>
			<DeckKey
				label={`Loop out, deck ${number}`}
				hint={`Loop out, deck ${number} (LOOP OUT)`}
				disabled={off}
				onPress={() => send({ kind: "loopOut", deck })}
				className={fit}
			>
				Out
			</DeckKey>
			<DeckKey
				label={looping ? `Exit the loop, deck ${number}` : `Reloop, deck ${number}`}
				hint={`${looping ? "Exit the loop" : "Reloop"}, deck ${number} (RELOOP/EXIT)`}
				on={looping}
				disabled={noLoop}
				onPress={() => send({ kind: "loopToggle", deck })}
				className={fit}
			>
				{/* Both words take the same room, so the keys beside it stay put as it changes. */}
				<span className="grid">
					<span key={String(looping)} className="fold-in col-start-1 row-start-1">
						{looping ? "Exit" : "Reloop"}
					</span>
					<span aria-hidden="true" className="invisible col-start-1 row-start-1">
						{looping ? "Reloop" : "Exit"}
					</span>
				</span>
			</DeckKey>
			<DeckKey
				label={`Halve the loop, deck ${number}`}
				hint={`Halve the loop, deck ${number} (◀ CUE/LOOP CALL)`}
				shortcut={performShortcut(deck, "LoopHalve")}
				disabled={noLoop}
				onPress={() => send({ kind: "loopHalve", deck })}
				className={fit}
			>
				½
			</DeckKey>
			<DeckKey
				label={`Double the loop, deck ${number}`}
				hint={`Double the loop, deck ${number} (CUE/LOOP CALL ▶)`}
				shortcut={performShortcut(deck, "LoopDouble")}
				disabled={noLoop}
				onPress={() => send({ kind: "loopDouble", deck })}
				className={fit}
			>
				×2
			</DeckKey>
		</KeyGroup>
	);
}

/** The beat loops, as the pads in BEAT LOOP mode: the one playing is lit. */
function BeatLoops({ deck, state, send, wide }: DeckParts & { wide: boolean }) {
	const number = deckNumber(deck);
	return (
		<KeyGroup>
			{BEAT_LOOPS.map((beats) => (
				<DeckKey
					key={beats}
					label={`Loop ${beatsLabel(beats)} beats, deck ${number}`}
					shortcut={beats === 4 ? performShortcut(deck, "Loop") : undefined}
					on={state.loopBeats === beats}
					disabled={!state.loaded || state.bpm === null}
					onPress={() => send({ kind: "beatLoop", deck, beats })}
					className={cn("px-0.5 font-mono", wide ? "min-w-5.5" : "min-w-5")}
				>
					{beatsLabel(beats)}
				</DeckKey>
			))}
		</KeyGroup>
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
	className,
}: {
	deck: DeckId;
	hotCues: readonly (number | null)[];
	cues: readonly Cue[];
	disabled: boolean;
	send: (control: Control) => void;
	/** How far apart the pads are. */
	className: string;
}) {
	return (
		<div className={cn("grid grid-cols-8", className)}>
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

/** The pads that have a key. */
const PAD_KEYS: Partial<Record<Pad, PerformDeckAction>> = {
	0: "PadA",
	1: "PadB",
	2: "PadC",
	3: "PadD",
};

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
	const keyed = PAD_KEYS[pad];
	const shortcut = keyed ? performShortcut(deck, keyed) : null;
	const key = keyHint(useShortcutLabel(shortcut));
	const shortcutsShown = useContext(ShortcutsShown);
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
		<div className="group @container relative">
			<button
				type="button"
				disabled={disabled}
				data-lit={set ? "" : undefined}
				aria-label={`${set ? "Hot cue" : "Set hot cue"} ${letter}, deck ${deckNumber(deck)}`}
				data-hint={`${set ? `Hot cue ${letter} at ${clock(at)}` : `Set hot cue ${letter}`}${key}`}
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
					"lights-up w-full justify-center px-2 font-semibold text-xs",
					shortcutsShown ? "h-9" : "h-7",
					"outline-none focus-visible:ring-2 focus-visible:ring-ring/60 disabled:opacity-40",
					!set && PAD_EMPTY,
				)}
				style={set ? padTint(color ?? CUE_COLORS[0].hex) : undefined}
			>
				{/* The letter sits in the middle, and the × pushes it aside as it slides in. */}
				<span
					className={cn(
						"flex flex-col items-center",
						set &&
							!disabled &&
							"transition-[translate] motion-pop motion-reduce:transition-none @[2.25rem]:group-focus-within:-translate-x-2 @[2.25rem]:group-hover:-translate-x-2",
					)}
				>
					{letter}
					{shortcut !== null && <ShortcutCap shortcut={shortcut} />}
				</span>
			</button>
			{/* Only on a pad with room beside it: over a narrow one a press meant to play would clear. */}
			{set && !disabled && (
				<button
					type="button"
					aria-label={`Clear hot cue ${letter}, deck ${deckNumber(deck)}`}
					data-hint={`Clear hot cue ${letter} (⇧ and press)`}
					onClick={clear}
					className="absolute top-1/2 right-1 hidden size-5 translate-x-2 -translate-y-1/2 place-items-center rounded-md text-foreground/60 opacity-0 outline-none transition-[translate,opacity] motion-pop hover:bg-foreground/10 hover:text-foreground focus-visible:translate-x-0 focus-visible:opacity-100 group-hover:translate-x-0 group-hover:opacity-100 motion-reduce:transition-none @[2.25rem]:grid [&_svg]:size-3"
				>
					<X />
				</button>
			)}
		</div>
	);
}
