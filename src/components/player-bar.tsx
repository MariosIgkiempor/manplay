import { useRouterState } from "@tanstack/react-router";
import { Popover, PopoverTrigger } from "@ui-sdk/react/popover";
import {
	AudioWaveform,
	ListMusic,
	Pause,
	Play,
	SkipBack,
	SkipForward,
	Volume2,
	VolumeX,
} from "lucide-react";
import {
	type CSSProperties,
	type ReactNode,
	type RefObject,
	useLayoutEffect,
	useRef,
	useState,
} from "react";
import { AddToPlaylistMenu } from "#/components/add-to-playlist-menu.tsx";
import { ArtistLinks } from "#/components/artist-links.tsx";
import { DeckEditor } from "#/components/grid-editor.tsx";
import { Marquee } from "#/components/marquee.tsx";
import { RepeatButton, ShuffleButton } from "#/components/player-modes.tsx";
import { Song } from "#/components/song.tsx";
import { TaggingStrip } from "#/components/tagging-strip.tsx";
import { Button } from "#/components/ui/button.tsx";
import { GrowPopup } from "#/components/ui/popup.tsx";
import { UpNext } from "#/components/up-next.tsx";
import { Disc } from "#/components/vinyl/disc.tsx";
import { WaveformSeek } from "#/components/waveform.tsx";
import { useDetail } from "#/context/detail-context.ts";
import { usePlayer, usePlayerTime } from "#/context/player-context.ts";
import { TrackOrderContext } from "#/context/track-order.ts";
import { PANE_ATTRIBUTE } from "#/lib/active-pane.ts";
import type { Track, TrackAnalysis } from "#/lib/api.ts";
import { type Cue, START_COLOR } from "#/lib/cues.ts";
import { clock } from "#/lib/format.ts";
import {
	GROW_CELL_ATTRIBUTE,
	GROW_FROM_ATTRIBUTE,
	GROW_OPENER_ATTRIBUTE,
} from "#/lib/grow-card.ts";
import { LEAVE_MOTION, popMotion, reducedMotion } from "#/lib/motion.ts";
import { DECK_COLUMNS, FRAME_CORNERS, SCREEN_FRAME } from "#/lib/page-layout.ts";
import { NOW_PLAYING_ATTRIBUTE } from "#/lib/playing-picker.ts";
import { useTrackCues, useTracks } from "#/lib/queries.ts";
import { typeScale } from "#/lib/type-scale.ts";
import { useQueueDrop } from "#/lib/use-queue-drop.ts";
import { useShortcut, useShortcutHint } from "#/lib/use-shortcuts.ts";
import { useTrackAnalysis } from "#/lib/use-track-analysis.ts";
import { setWaveformShown, useWaveformShown } from "#/lib/use-waveform-shown.ts";
import { cn } from "#/lib/utils.ts";

/** A figure on the deck: large and mono, with a small mono caption under it. */
function Readout({
	caption,
	hint,
	children,
}: {
	caption: ReactNode;
	hint?: string;
	children: ReactNode;
}) {
	return (
		<div className="shrink-0 text-right" data-hint={hint}>
			<div className="font-mono font-semibold text-lg tabular-nums leading-none">{children}</div>
			<div className={cn(typeScale.figureCaption, "mt-1 tabular-nums")}>{caption}</div>
		</div>
	);
}

/** BPM and key of the playing song, the two figures a DJ checks before mixing it. */
function TempoKey({ track }: { track: Track }) {
	return (
		<Song song={track}>
			{track.bpm !== null && (
				<Readout caption="BPM">
					<Song.Bpm className="text-lg leading-none" />
				</Readout>
			)}
			{track.key !== null && (
				<Readout caption="Key">
					<Song.Key className="align-top" />
				</Readout>
			)}
		</Song>
	);
}

const NO_CUES: readonly Cue[] = [];

/**
 * The playing song's record, turning while it plays with the cover as its label, then its title
 * and artist, as wide as the sidebar above it. Names too long for
 * it scroll round. The title opens the song and the artist the artist; a right-click offers the
 * same menu as a song in any list, stepping through the queue.
 */
function NowPlaying({ track, error }: { track: Track; error: string | null }) {
	const detail = useDetail();
	const p = usePlayer();
	return (
		<TrackOrderContext.Provider value={p.queue.map((t) => t.id)}>
			<AddToPlaylistMenu tracks={[track]} label={track.title}>
				<div
					className="flex min-w-0 items-center gap-3"
					{...{ [NOW_PLAYING_ATTRIBUTE]: "", [GROW_CELL_ATTRIBUTE]: "" }}
				>
					<span className="block shrink-0" {...{ [GROW_FROM_ATTRIBUTE]: "" }}>
						<Disc label={{ cover: track.id }} spin={p.playing} className="size-12" />
					</span>
					<div className="min-w-0 flex-1">
						<Marquee>
							<button
								type="button"
								data-hint={`${track.title} · open song`}
								{...{ [GROW_OPENER_ATTRIBUTE]: "" }}
								onClick={() =>
									detail.open({
										kind: "song",
										trackId: track.id,
										list: p.queue.map((t) => t.id),
									})
								}
								className="text-left font-medium text-sm hover:underline"
							>
								{track.title}
							</button>
						</Marquee>
						<Marquee className="text-muted-foreground text-xs">
							{error ?? <ArtistLinks artist={track.artist} />}
						</Marquee>
					</div>
				</div>
			</AddToPlaylistMenu>
		</TrackOrderContext.Provider>
	);
}

/** The playing song as the library has it now, so edits (title, BPM, grid) show at once. */
export function useCurrentTrack(): Track | null {
	const { current } = usePlayer();
	const tracks = useTracks();
	if (!current) {
		return null;
	}
	return tracks.data?.find((t) => t.id === current.id) ?? current;
}

/**
 * The song the bar shows: the playing one, or after the queue runs out the one that was playing,
 * so the bar keeps its contents while it slides away.
 */
function useShownTrack(current: Track | null): Track | null {
	const last = useRef<Track | null>(current);
	if (current) {
		last.current = current;
	}
	return current ?? last.current;
}

/**
 * Back to the song's main cue (rekordbox's orange one) and stopped there, as the CUE button on a
 * CDJ does while it plays. Shown only for songs that have one.
 */
export function CueButton({ cue, className }: { cue: Cue; className?: string }) {
	const p = usePlayer();
	return (
		<button
			type="button"
			aria-label="Back to the cue"
			data-hint="Back to the cue and pause"
			// Round and orange like the CUE button on the deck above and on a CDJ.
			className={cn(
				"mx-0.5 grid size-8 shrink-0 place-items-center rounded-full border-2 font-semibold text-3xs tracking-wide outline-none transition-colors hover:bg-[color-mix(in_oklch,var(--cue)_15%,transparent)] focus-visible:ring-2 focus-visible:ring-ring/60",
				className,
			)}
			style={
				{ borderColor: START_COLOR, color: START_COLOR, "--cue": START_COLOR } as CSSProperties
			}
			onClick={() => {
				if (p.playing) {
					p.toggle();
				}
				p.seek(cue.start);
			}}
		>
			CUE
		</button>
	);
}

/** Time left, with the song's length under it: what a DJ reads to time the next mix. */
function TimeLeft() {
	const p = usePlayer();
	const time = usePlayerTime();
	const duration = Number.isFinite(p.duration) && p.duration > 0 ? p.duration : 0;
	const left = Math.max(0, duration - time);
	return (
		<Readout caption={clock(duration)} hint="Time left / length">
			−{clock(left)}
		</Readout>
	);
}

/**
 * Shuffle, previous, play, the main cue when the song has one, next, repeat, and the big
 * waveform's switch.
 */
function Transport({
	mainCue,
	waveform,
	onWaveform,
}: {
	mainCue: Cue | null;
	waveform: boolean;
	onWaveform: (on: boolean) => void;
}) {
	const p = usePlayer();
	const PlayIcon = p.playing ? Pause : Play;
	const waveformHint = useShortcutHint(
		"waveform",
		waveform ? "Hide the grid editor" : "Show the grid editor",
	);
	return (
		<div className="flex shrink-0 items-center gap-1">
			<ShuffleButton />
			<Button variant="ghost" size="icon" aria-label="Previous" onClick={p.prev}>
				<SkipBack />
			</Button>
			<Button size="icon" aria-label={p.playing ? "Pause" : "Play"} onClick={p.toggle}>
				<PlayIcon />
			</Button>
			{mainCue && <CueButton cue={mainCue} />}
			<Button variant="ghost" size="icon" aria-label="Next" disabled={!p.hasNext} onClick={p.next}>
				<SkipForward />
			</Button>
			<RepeatButton />
			<Button
				variant="ghost"
				size="icon"
				aria-label="Show the waveform"
				aria-pressed={waveform}
				data-hint={waveformHint}
				className={waveform ? "text-primary" : "text-muted-foreground"}
				onClick={() => onWaveform(!waveform)}
			>
				<AudioWaveform />
			</Button>
		</div>
	);
}

/** How far the bar sinks as it leaves, in pixels, while it fades. */
const SINK_PX = 24;

/**
 * Brings the bar up out of the status bar's edge when a song starts, and lets it sink and fade as
 * the queue runs out. The pages take or give back the bar's room at once, in one layout, instead
 * of reflowing every frame of a height animation; while it leaves, the bar lies over the page's
 * foot (`leaving`) and is let go once it has faded.
 */
function usePlayerPresence(open: boolean, bar: RefObject<HTMLElement | null>): boolean {
	const [wasOpen, setWasOpen] = useState(open);
	const [leaving, setLeaving] = useState(false);
	if (wasOpen !== open) {
		setWasOpen(open);
		setLeaving(!(open || reducedMotion()));
	}
	const drawnOpen = useRef(open);
	useLayoutEffect(() => {
		const el = bar.current;
		const changed = drawnOpen.current !== open;
		drawnOpen.current = open;
		if (!(el && changed) || reducedMotion()) {
			return;
		}
		const motion = open
			? el.animate(
					[
						{ translate: "0 100%", opacity: 0 },
						{ translate: "0 0", opacity: 1 },
					],
					popMotion(),
				)
			: el.animate(
					[
						{ translate: "0 0", opacity: 1 },
						{ translate: `0 ${SINK_PX}px`, opacity: 0 },
					],
					{
						...LEAVE_MOTION,
						fill: "forwards",
					},
				);
		const letGo = () => setLeaving(false);
		if (!open) {
			motion.finished.then(letGo, () => undefined);
		}
		return () => motion.cancel();
	}, [open, bar]);
	return leaving;
}

/**
 * What opens over the player while a song is loaded: the tagging strip and the grid editor. They
 * sit under the pages, beside the sidebar, which keeps its whole height. They wait with the bar
 * on the performance page.
 */
export function PlayerDeck() {
	const current = useCurrentTrack();
	const waveform = useWaveformShown();
	const shown = useBarShown(current);
	if (!(current && shown)) {
		return null;
	}
	return (
		<div {...{ [PANE_ATTRIBUTE]: "player" }} className="shrink-0 pr-2 pb-2 empty:hidden">
			<TaggingStrip />
			{waveform && (
				<div className={cn(FRAME_CORNERS, "overflow-hidden")}>
					<DeckEditor track={current} />
				</div>
			)}
		</div>
	);
}

/**
 * The player, below the pages. It slides up when a song starts and away when the queue runs out;
 * pausing keeps it. The song column lines up with the sidebar. The deck beside it is a frame under
 * the page's: the buttons on the left, the song's waveform with its hot cues, then BPM, key, time
 * and volume.
 */
export function PlayerBar() {
	const p = usePlayer();
	// Space by default, wherever the focus is, unless typing.
	useShortcut("play", p.toggle);
	const current = useCurrentTrack();
	const shown = useShownTrack(current);
	const open = useBarShown(current);
	const analysis = useTrackAnalysis(shown?.id ?? null).data ?? null;
	const cues = useTrackCues(shown?.id ?? null).data ?? NO_CUES;
	const mainCue = cues?.find((c) => c.main) ?? null;
	const waveform = useWaveformShown();
	const footer = useRef<HTMLElement>(null);
	const leaving = usePlayerPresence(open, footer);
	const playNextZone = useQueueDrop("next", "area");

	return (
		<div
			inert={!open}
			// Clips the bar below its own foot, so it rises out of the status bar's edge and sinks into it.
			className="relative shrink-0 [clip-path:inset(-100vh_0_0_0)]"
		>
			<footer
				ref={footer}
				{...{ [PANE_ATTRIBUTE]: "player" }}
				className={cn(
					"bg-canvas",
					leaving && "absolute inset-x-0 bottom-0",
					!(open || leaving) && "hidden",
				)}
			>
				{/* Under the big waveform the bar is a strip: the deck above already takes the room. */}
				<div
					ref={playNextZone}
					className={cn(DECK_COLUMNS, "items-center", waveform ? "h-12" : "h-16")}
				>
					<div className="min-w-0 pr-4 pl-3">
						{shown && <NowPlaying track={shown} error={p.error} />}
					</div>

					{/* The transport, the song's timeline (its waveform once analysed) and the readouts, */}
					{/* on a frame that lines up with the page's frame above it. */}
					<div className="h-full min-w-0 pr-2 pb-2">
						<div className={cn(SCREEN_FRAME, "flex h-full min-w-0 items-center gap-3.5 px-3")}>
							<Transport mainCue={mainCue} waveform={waveform} onWaveform={setWaveformShown} />
							<SeekBar analysis={analysis} cues={cues} />
							{shown && <TempoKey track={shown} />}
							<TimeLeft />
							<Volume open={open} />
						</div>
					</div>
				</div>
			</footer>
		</div>
	);
}

/**
 * Whether the bar is up: with a song, except on the performance page, whose decks have the room;
 * the player waits there, paused, with its song.
 */
function useBarShown(current: Track | null): boolean {
	const performing = useRouterState({ select: (r) => r.location.pathname === "/perform" });
	return current !== null && !performing;
}

/** The volume and what plays next, at the deck's right end. */
function Volume({ open }: { open: boolean }) {
	const p = usePlayer();
	const muteHint = useShortcutHint("mute", p.muted ? "Unmute" : "Mute");
	const shownVolume = p.muted ? 0 : p.volume;
	return (
		<div className="flex shrink-0 items-center gap-1 pl-1">
			<Button
				variant="ghost"
				size="icon-sm"
				aria-label="Mute"
				aria-pressed={p.muted}
				data-hint={muteHint}
				className="text-muted-foreground"
				onClick={p.toggleMute}
			>
				{p.muted ? <VolumeX /> : <Volume2 />}
			</Button>
			<input
				type="range"
				aria-label="Volume"
				className="slider mr-1 w-20"
				style={{ "--fill": shownVolume } as CSSProperties}
				min={0}
				max={1}
				step={0.01}
				value={shownVolume}
				onChange={(e) => p.setVolume(Number(e.target.value))}
			/>
			<QueueButton open={open} />
		</div>
	);
}

/** What plays next, in a card that grows out of its button; Q opens it too. */
function QueueButton({ open }: { open: boolean }) {
	const [shown, setShown] = useState(false);
	// The bar going away closes the card, so it does not open again with the next song.
	if (shown && !open) {
		setShown(false);
	}
	useShortcut("queue", () => setShown((was) => open && !was));
	const hint = useShortcutHint("queue", "Up next");
	const queueZone = useQueueDrop("end", "row");
	return (
		<Popover open={shown} onOpenChange={setShown}>
			<PopoverTrigger
				ref={queueZone}
				render={<Button variant="ghost" size="icon" />}
				aria-label="Up next"
				data-hint={hint}
				className={shown ? "text-primary" : "text-muted-foreground"}
			>
				<ListMusic />
			</PopoverTrigger>
			{/* The card takes the focus, not its first button (Clear), so Enter clears nothing. */}
			<GrowPopup overlap={32} side="top" align="end" initialFocus="content" className="w-96 p-1">
				<div className="max-h-[min(32rem,calc(100dvh-12rem))] overflow-y-auto overscroll-contain py-1">
					<UpNext />
				</div>
			</GrowPopup>
		</Popover>
	);
}

/** The track's waveform when it has been analysed, else a plain slider. */
export function SeekBar({
	analysis,
	cues,
	className,
}: {
	analysis: TrackAnalysis | null;
	cues: readonly Cue[];
	/** For the waveform. */
	className?: string;
}) {
	const p = usePlayer();
	// Draws the bar again on every report, so a seek moves the playhead while the song is paused too.
	const time = usePlayerTime();
	const duration = Number.isFinite(p.duration) && p.duration > 0 ? p.duration : 0;
	if (analysis) {
		return (
			<WaveformSeek
				analysis={analysis}
				position={p.getTime}
				speed={p.getSpeed}
				running={p.playing}
				duration={duration}
				disabled={false}
				hand={{ hold: p.hold, moveTo: p.seek, letGo: p.letGo }}
				cues={cues}
				quiet
				className={cn("h-9 min-w-0", className)}
			/>
		);
	}
	return (
		<input
			type="range"
			aria-label="Seek"
			className="slider flex-1"
			style={
				{ "--fill": duration === 0 ? 0 : Math.min(time, duration) / duration } as CSSProperties
			}
			min={0}
			max={duration}
			step={0.1}
			value={Math.min(time, duration)}
			onChange={(e) => p.seek(Number(e.target.value))}
		/>
	);
}
