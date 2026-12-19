import {
	ChevronDown,
	Ellipsis,
	Grid3x3,
	ListMusic,
	Pause,
	Play,
	SkipBack,
	SkipForward,
} from "lucide-react";
import { type ReactNode, type RefObject, useRef, useState } from "react";
import { AddToPlaylistMenu } from "#/components/add-to-playlist-menu.tsx";
import { ArtistLinks } from "#/components/artist-links.tsx";
import { DeckEditor } from "#/components/grid-editor.tsx";
import { MoreButton } from "#/components/more-button.tsx";
import { PhoneSheet, useSheetPresence } from "#/components/phone/phone-sheet.tsx";
import { CueButton, SeekBar, useCurrentTrack } from "#/components/player-bar.tsx";
import { RepeatButton, ShuffleButton } from "#/components/player-modes.tsx";
import { TaggingStrip } from "#/components/tagging-strip.tsx";
import { Button } from "#/components/ui/button.tsx";
import { UpNext } from "#/components/up-next.tsx";
import { Disc } from "#/components/vinyl/disc.tsx";
import { KeyChip } from "#/components/vinyl/key-chip.tsx";
import { WaveformSeek } from "#/components/waveform.tsx";
import { useDetail } from "#/context/detail-context.ts";
import { usePlayer, usePlayerTime } from "#/context/player-context.ts";
import { SaveSlotContext } from "#/context/status-context.ts";
import { TrackOrderContext } from "#/context/track-order.ts";
import type { Track, TrackAnalysis } from "#/lib/api.ts";
import { type Cue, defaultColor, PAD_LETTERS } from "#/lib/cues.ts";
import { clock } from "#/lib/format.ts";
import { formatBpm } from "#/lib/musical-key.ts";
import { setPhonePlayer, usePhonePlayer } from "#/lib/phone-player-open.ts";
import { useTrackCues } from "#/lib/queries.ts";
import type { Way } from "#/lib/touch-swipe.ts";
import { typeScale } from "#/lib/type-scale.ts";
import { PUSH_SONG, useSwipeAway } from "#/lib/use-swipe-away.ts";
import { follow, snapBack, useTouchSwipe } from "#/lib/use-touch-swipe.ts";
import { useTrackAnalysis } from "#/lib/use-track-analysis.ts";
import { cn } from "#/lib/utils.ts";
import { FIGURE, sideNumber } from "#/lib/vinyl.ts";

/**
 * How long a song pushed aside waits for the player to change song: changing never asks first, so
 * the next one always comes, only later on a phone whose player loads it first.
 */
const SONG_WAIT_MS = 5000;

/**
 * Next and previous by pushing the song aside on `area`: left for the next one, right for the one
 * before, each when there is one. Unlike the Previous button, right never starts the song again.
 * `song` follows the finger, slides out, and the song it changed to comes in from the other side.
 * `onUp`, when given, is what pushing it up does.
 */
function useSongSwipe(
	area: RefObject<HTMLElement | null>,
	song: RefObject<HTMLElement | null>,
	onUp?: () => void,
) {
	const player = usePlayer();
	const ways: Way[] = [];
	if (player.index > 0) {
		ways.push("right");
	}
	if (player.hasNext) {
		ways.push("left");
	}
	useSwipeAway(area, song, {
		ways,
		distance: PUSH_SONG,
		go: (way) => (way === "left" ? player.next() : player.jumpTo(player.index - 1)),
		showing: `${player.index} ${player.current?.id}`,
		enter: true,
		waitMs: SONG_WAIT_MS,
	});
	useTouchSwipe(area, {
		ways: ["up"],
		distance: PUSH_SONG,
		enabled: onUp !== undefined,
		onMove: (axis, offset) => follow(song.current, axis, offset),
		onRelease: (verdict) => {
			snapBack(song.current);
			if (verdict.result === "commit") {
				onUp?.();
			}
		},
	});
}

/** How far through the song it is, as a line along the small player's foot. */
function Progress() {
	const { duration } = usePlayer();
	const time = usePlayerTime();
	const share = duration > 0 ? Math.min(1, time / duration) : 0;
	return (
		<div aria-hidden="true" className="absolute inset-x-0 bottom-0 h-0.5">
			<div className="h-full origin-left bg-primary" style={{ transform: `scaleX(${share})` }} />
		</div>
	);
}

/** Time played, in the mono face. */
function Elapsed({ className }: { className?: string }) {
	const time = usePlayerTime();
	return <span className={cn(FIGURE, "text-muted-foreground", className)}>{clock(time)}</span>;
}

/** The song's record, its cover as the label, turning while it plays and held where it stopped. */
function SongDisc({ track, className }: { track: Track; className?: string }) {
	const { playing } = usePlayer();
	return (
		<Disc
			label={{ cover: track.id }}
			spin
			className={cn(className, !playing && "[animation-play-state:paused]")}
		/>
	);
}

/** Who made the song and its BPM and key, on one line under its title. */
function SongFacts({ track }: { track: Track }) {
	const { error } = usePlayer();
	return (
		<span className="flex min-w-0 items-center gap-1.5 text-muted-foreground text-xs">
			<span className="min-w-0 truncate">{error ?? track.artist}</span>
			{error === null && track.bpm !== null && (
				<span className={cn(FIGURE, "shrink-0")}>· {formatBpm(track.bpm)}</span>
			)}
			{error === null && track.key !== null && (
				<KeyChip musicalKey={track.key} className="shrink-0" />
			)}
		</span>
	);
}

/** Play or pause, round and in the accent. */
function PlayButton({ size }: { size: "small" | "large" }) {
	const player = usePlayer();
	const Icon = player.playing ? Pause : Play;
	return (
		<button
			type="button"
			aria-label={player.playing ? "Pause" : "Play"}
			onClick={player.toggle}
			className={cn(
				"press-squash grid shrink-0 place-items-center rounded-full bg-primary text-primary-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring/60 focus-visible:ring-offset-2 [&_svg]:fill-current",
				size === "small"
					? "size-[2.125rem] [&_svg]:size-3.5"
					: "size-16 shadow-[0_6px_18px_-6px_var(--primary)] [&_svg]:size-6",
			)}
		>
			<Icon />
		</button>
	);
}

/**
 * The small player, floating over the foot of the page above the tabs: the song's record turning,
 * its name, BPM and key, and play. Pressing the song opens Now playing, and so does pushing it up;
 * pushed aside it changes song.
 */
function SmallPlayer({ track }: { track: Track }) {
	const area = useRef<HTMLElement>(null);
	const song = useRef<HTMLButtonElement>(null);
	useSongSwipe(area, song, () => setPhonePlayer({ open: true }));
	return (
		<section
			ref={area}
			aria-label="Player"
			className="overflow-hidden rounded-2xl border border-foreground/10 bg-frame/95 shadow-[0_8px_24px_-8px_oklch(0_0_0/35%)] backdrop-blur-md"
		>
			<TaggingStrip />
			<div className="relative flex h-[3.625rem] items-center gap-3 pr-3 pl-2">
				{/* The song slides within its own place, not over the buttons beside it. */}
				<div className="min-w-0 flex-1 overflow-hidden">
					<button
						ref={song}
						type="button"
						aria-label={`Open the player: ${track.title}`}
						onClick={() => setPhonePlayer({ open: true })}
						className="flex w-full min-w-0 items-center gap-2.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring/60 focus-visible:ring-inset"
					>
						<SongDisc track={track} className="w-[2.625rem]" />
						<span className="min-w-0">
							<span className="block truncate font-semibold text-sm">{track.title}</span>
							<SongFacts track={track} />
						</span>
					</button>
				</div>
				<Elapsed className="text-xs" />
				<PlayButton size="small" />
				<Progress />
			</div>
		</section>
	);
}

/** Time played and time left, at the ends of the waveform. */
function Times() {
	const { duration } = usePlayer();
	const time = usePlayerTime();
	return (
		<div className="flex justify-between font-mono text-[0.6875rem] text-muted-foreground tabular-nums">
			<span>{clock(time)}</span>
			<span>−{clock(Math.max(0, duration - time))}</span>
		</div>
	);
}

/** Shuffle at one end and repeat at the other, the song's own buttons between them. */
function Transport({ track }: { track: Track }) {
	const player = usePlayer();
	const cue = useTrackCues(track.id).data?.find((c) => c.main);
	const mode = "size-11 [&_svg:not([class*='size-'])]:size-5";
	return (
		<div className="flex items-center justify-between">
			<ShuffleButton className={mode} />
			<div className="flex items-center gap-4">
				<Button variant="ghost" className="size-14" aria-label="Previous" onClick={player.prev}>
					<SkipBack className="size-6 fill-current" />
				</Button>
				<PlayButton size="large" />
				{cue && <CueButton cue={cue} />}
				<Button
					variant="ghost"
					className="size-14"
					aria-label="Next"
					disabled={!player.hasNext}
					onClick={player.next}
				>
					<SkipForward className="size-6 fill-current" />
				</Button>
			</div>
			<RepeatButton className={mode} />
		</div>
	);
}

/**
 * The deck seen from above: the platter with the song's record on it, the cover as its label,
 * turning while the song plays, and the tonearm, which swings onto the groove as it starts.
 */
function Turntable({ track }: { track: Track }) {
	const { playing } = usePlayer();
	return (
		<div className="relative mx-auto aspect-square w-[min(80vw,36dvh)] shrink-0 rounded-full border border-foreground/12 bg-frame shadow-xs">
			<SongDisc track={track} className="absolute inset-[3.5%]" />
			<span
				aria-hidden="true"
				className={cn(
					"absolute top-[1%] right-[3%] h-[56%] w-[1.8%] origin-[50%_2%] rounded-full bg-muted-foreground transition-[rotate] motion-pop motion-reduce:transition-none",
					playing ? "rotate-[25deg]" : "rotate-[6deg]",
				)}
			>
				<span className="absolute -bottom-[4%] left-1/2 h-[9%] w-[280%] -translate-x-1/2 rounded-[3px] bg-foreground" />
			</span>
			<span
				aria-hidden="true"
				className="absolute top-[-2.5%] right-[0.5%] size-[7%] rounded-full border-[3px] border-canvas bg-foreground/20"
			/>
		</div>
	);
}

/** The last hot cue the song has passed, on its colour, or a dash before the first one. */
function CueReadout({ cues }: { cues: readonly Cue[] }) {
	const time = usePlayerTime();
	const passed = cues
		.filter((c) => c.slot !== null && c.start <= time + 0.05)
		.reduce<Cue | null>((last, c) => (last === null || c.start >= last.start ? c : last), null);
	if (passed?.slot === null || passed === null) {
		return <span className="text-muted-foreground">–</span>;
	}
	return (
		<span
			className="inline-block min-w-[1.6em] rounded px-1 font-semibold text-black/85"
			style={{ background: passed.color || defaultColor(passed.slot) }}
		>
			{PAD_LETTERS[passed.slot] ?? ""}
		</span>
	);
}

/** BPM, key and the cue last passed: what a DJ reads off a CDJ's screen. */
function Readouts({ track, cues }: { track: Track; cues: readonly Cue[] }) {
	const cells: { label: string; value: ReactNode }[] = [
		{ label: "BPM", value: track.bpm === null ? "–" : formatBpm(track.bpm) },
		{
			label: "Key",
			value: track.key === null ? "–" : <KeyChip musicalKey={track.key} className="text-xs" />,
		},
		{ label: "From cue", value: <CueReadout cues={cues} /> },
	];
	return (
		<dl className="grid grid-cols-3 divide-x divide-hairline rounded-xl border border-foreground/12 bg-frame">
			{cells.map(({ label, value }) => (
				<div key={label} className="flex flex-col items-center gap-0.5 py-2">
					<dd className="flex h-6 items-center font-mono font-semibold text-lg tabular-nums">
						{value}
					</dd>
					<dt className="order-last font-mono text-[0.59375rem] text-muted-foreground uppercase tracking-[0.12em]">
						{label}
					</dt>
				</div>
			))}
		</dl>
	);
}

/** The song's waveform with its hot cues lettered on it, as a seek bar, or a slider before analysis. */
function Wave({ analysis, cues }: { analysis: TrackAnalysis | null; cues: readonly Cue[] }) {
	const p = usePlayer();
	const duration = Number.isFinite(p.duration) && p.duration > 0 ? p.duration : 0;
	if (!analysis) {
		return (
			<div className="flex h-12 items-center">
				<SeekBar analysis={null} cues={cues} />
			</div>
		);
	}
	return (
		<WaveformSeek
			analysis={analysis}
			position={p.getTime}
			running={p.playing}
			duration={duration}
			disabled={false}
			onSeek={p.seek}
			cues={cues}
			quiet
			className="h-12 min-w-0"
		/>
	);
}

/**
 * The eight hot cue pads, as on a CDJ: a set pad is lit in its colour and jumps there and plays; a
 * free one stays dark (cues are set in Grid & cues).
 */
function Pads({ cues }: { cues: readonly Cue[] }) {
	const p = usePlayer();
	return (
		<div className="grid grid-cols-4 gap-[0.4375rem]">
			{PAD_LETTERS.map((letter, slot) => {
				const cue = cues.find((c) => c.slot === slot);
				return (
					<button
						key={letter}
						type="button"
						disabled={!cue}
						aria-label={cue ? `Jump to hot cue ${letter}` : `Hot cue ${letter}, not set`}
						onClick={() => {
							if (!cue) {
								return;
							}
							p.seek(cue.start);
							if (!p.playing) {
								p.toggle();
							}
						}}
						className={cn(
							"press-squash grid h-[2.375rem] place-items-center rounded-[0.5625rem] font-mono font-semibold text-[0.8125rem] outline-none focus-visible:ring-2 focus-visible:ring-ring/60",
							cue ? "text-black/85" : "bg-foreground/[0.06] text-muted-foreground",
						)}
						style={cue ? { background: cue.color || defaultColor(slot) } : undefined}
					>
						{letter}
					</button>
				);
			})}
		</div>
	);
}

/** The grid and cue editor, with what it offers (Undo, Revert, Saved) on a line above it. */
function Deck({ track, saveSlot }: { track: Track; saveSlot: ReactNode }) {
	return (
		<div className="min-h-0 flex-1 overflow-y-auto overscroll-contain bg-neutral-950">
			<div className="flex min-h-9 items-center px-3">{saveSlot}</div>
			<DeckEditor track={track} />
		</div>
	);
}

/** Round buttons on the player's top line. */
const TOP_BUTTON =
	"grid size-9 place-items-center rounded-full text-muted-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring/60 aria-pressed:bg-primary/12 aria-pressed:text-primary [&_svg]:size-5";

/**
 * Now playing: a whole turntable. The record turns with the cover as its label, under it the
 * song's name, its BPM, key and last cue, the waveform with its lettered cues, the eight cue pads
 * and the transport. Grid & cues swaps the turntable for the grid and cue editor, Up next for the queue.
 */
function FullPlayer({ track }: { track: Track }) {
	const player = usePlayer();
	const detail = useDetail();
	const { view } = usePhonePlayer();
	const [slot, setSlot] = useState<HTMLElement | null>(null);
	const analysis = useTrackAnalysis(track.id).data ?? null;
	const cues = useTrackCues(track.id).data ?? [];
	const order = player.queue.map((t) => t.id);
	const song = useRef<HTMLDivElement>(null);
	useSongSwipe(song, song);
	const deck = view === "deck";
	const queue = view === "queue";
	const cover = view === "cover";
	return (
		<SaveSlotContext.Provider value={slot}>
			<TrackOrderContext.Provider value={order}>
				<header className="grid h-11 shrink-0 grid-cols-[1fr_auto_1fr] items-center px-3">
					<button
						type="button"
						aria-label="Close the player"
						className={TOP_BUTTON}
						onClick={() => setPhonePlayer({ open: false })}
					>
						<ChevronDown />
					</button>
					<span className="font-mono text-[0.6875rem] text-primary uppercase tracking-[0.1em]">
						{sideNumber(Math.max(0, player.index))} · 33⅓
					</span>
					<span className="flex items-center justify-self-end gap-1">
						<button
							type="button"
							aria-label="Grid & cues"
							aria-pressed={deck}
							className={TOP_BUTTON}
							onClick={() => setPhonePlayer({ view: deck ? "cover" : "deck" })}
						>
							<Grid3x3 />
						</button>
						<button
							type="button"
							aria-label="Up next"
							aria-pressed={queue}
							className={TOP_BUTTON}
							onClick={() => setPhonePlayer({ view: queue ? "cover" : "queue" })}
						>
							<ListMusic />
						</button>
						<AddToPlaylistMenu tracks={[track]} label={track.title}>
							<MoreButton
								label={`More for ${track.title}`}
								icon={<Ellipsis />}
								className="size-9 rounded-full text-muted-foreground"
							/>
						</AddToPlaylistMenu>
					</span>
				</header>
				{deck && (
					<Deck
						track={track}
						saveSlot={
							<div
								ref={setSlot}
								className="dark flex min-w-0 items-center gap-2 text-neutral-200 text-xs"
							/>
						}
					/>
				)}
				{queue && (
					<div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 py-2">
						<UpNext nowPlaying={false} />
					</div>
				)}
				{/* The song, pushed aside for the next or the previous one: its record, and its name. */}
				<div
					ref={song}
					className={cn("shrink-0", cover && "flex min-h-0 flex-1 flex-col justify-center")}
				>
					{cover && <Turntable track={track} />}
					<div className="px-5 pt-4 text-center">
						<button
							type="button"
							onClick={() => {
								setPhonePlayer({ open: false });
								detail.open({ kind: "song", trackId: track.id, list: order });
							}}
							className={cn(
								typeScale.screenTitle,
								"block w-full truncate px-2 py-0.5 text-[1.625rem] outline-none focus-visible:ring-2 focus-visible:ring-ring/60",
							)}
						>
							{track.title}
						</button>
						<div className="truncate text-muted-foreground text-sm">
							{player.error ?? (
								<>
									<ArtistLinks artist={track.artist} />
									{track.album !== "" && ` · ${track.album}`}
								</>
							)}
						</div>
					</div>
				</div>
				<div className="shrink-0 space-y-3.5 px-5 pt-4 pb-[calc(env(safe-area-inset-bottom)+1.25rem)]">
					{cover && <Readouts track={track} cues={cues} />}
					<div className="space-y-1.5">
						<Wave analysis={analysis} cues={cues} />
						<Times />
					</div>
					{cover && <Pads cues={cues} />}
					<Transport track={track} />
				</div>
			</TrackOrderContext.Provider>
		</SaveSlotContext.Provider>
	);
}

/** The player on a phone: a small one floating above the tabs, and Now playing, which rises over the app. */
export function PhonePlayer() {
	const track = useCurrentTrack();
	const open = usePhonePlayer().open && track !== null;
	const { drawn, gone } = useSheetPresence(open);
	if (track === null) {
		return null;
	}
	return (
		<>
			<div className="contents" inert={open}>
				<SmallPlayer track={track} />
			</div>
			{drawn && (
				<PhoneSheet
					open={open}
					label="Player"
					onDismiss={() => setPhonePlayer({ open: false })}
					onClosed={gone}
					className="bg-canvas"
				>
					<FullPlayer track={track} />
				</PhoneSheet>
			)}
		</>
	);
}
