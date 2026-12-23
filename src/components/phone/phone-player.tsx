import {
	ChevronDown,
	Ellipsis,
	Grid3x3,
	ListMusic,
	Pause,
	Play,
	RotateCw,
	SkipBack,
	SkipForward,
	TriangleAlert,
} from "lucide-react";
import { type ReactNode, type RefObject, useLayoutEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { DeckEditor } from "#/components/grid-editor.tsx";
import { Marquee } from "#/components/marquee.tsx";
import { RoundButton } from "#/components/phone/phone-buttons.tsx";
import {
	letGoOfBar,
	lowerSheet,
	PhoneSheet,
	PULL_SHEET,
	raiseSheet,
	useSheetPresence,
} from "#/components/phone/phone-sheet.tsx";
import { PhoneUndo } from "#/components/phone/phone-undo.tsx";
import { SongLine } from "#/components/phone/song-line.tsx";
import { CueButton, SeekBar, useCurrentTrack } from "#/components/player-bar.tsx";
import { RepeatButton, ShuffleButton } from "#/components/player-modes.tsx";
import { Song } from "#/components/song.tsx";
import { useTaggingStrip } from "#/components/tagging-strip.tsx";
import { Button } from "#/components/ui/button.tsx";
import { UpNext } from "#/components/up-next.tsx";
import { Disc } from "#/components/vinyl/disc.tsx";
import { KeyChip } from "#/components/vinyl/key-chip.tsx";
import { BeatLoader } from "#/components/vinyl/states.tsx";
import { type DetailView, useDetail } from "#/context/detail-context.ts";
import { usePlayer, usePlayerTime } from "#/context/player-context.ts";
import { SaveSlotContext } from "#/context/status-context.ts";
import { TrackOrderContext } from "#/context/track-order.ts";
import { albumKey } from "#/lib/albums.ts";
import type { Track } from "#/lib/api.ts";
import { type Cue, defaultColor, PAD_LETTERS } from "#/lib/cues.ts";
import { DRAG_SCROLL, DROP_HOLD } from "#/lib/drag-drop.ts";
import { describeError } from "#/lib/errors.ts";
import { clock } from "#/lib/format.ts";
import { LIST_EDGE } from "#/lib/list-edge-motion.ts";
import { useListMotion } from "#/lib/list-motion.ts";
import { popMotion, reducedMotion, TRAVEL_MOTION } from "#/lib/motion.ts";
import { formatBpm } from "#/lib/musical-key.ts";
import { splitNames } from "#/lib/names.ts";
import { openPhoneMenu } from "#/lib/phone-menu.ts";
import { SCREEN_SCROLLER_ATTRIBUTE } from "#/lib/phone-navigator.ts";
import { type PhonePlayerView, setPhonePlayer, usePhonePlayer } from "#/lib/phone-player-open.ts";
import { useTrackCues } from "#/lib/queries.ts";
import type { Way } from "#/lib/touch-swipe.ts";
import { tourTarget } from "#/lib/tutorial-script.ts";
import { typeScale } from "#/lib/type-scale.ts";
import { useFootGlide } from "#/lib/use-foot-glide.ts";
import { PUSH_SONG, useSwipeAway } from "#/lib/use-swipe-away.ts";
import { useTouchSwipe } from "#/lib/use-touch-swipe.ts";
import { useTrackAnalysis } from "#/lib/use-track-analysis.ts";
import { useWaitingForSound } from "#/lib/use-waiting-for-sound.ts";
import { cn } from "#/lib/utils.ts";
import { FIGURE } from "#/lib/vinyl.ts";

/**
 * How long a song pushed aside waits for the player to change song: changing never asks first, so
 * the next one always comes, only later on a phone whose player loads it first.
 */
const SONG_WAIT_MS = 5000;

/**
 * Next and previous by pushing the song aside on `area`: left for the next one, right for the one
 * before, each when there is one. Unlike the Previous button, right never starts the song again.
 * `song` follows the finger, slides out, and the song it changed to comes in from the other side.
 */
function useSongSwipe(area: RefObject<HTMLElement | null>, song: RefObject<HTMLElement | null>) {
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

/** What keeps the song from being heard, in place of who made it: it failed, or it is on its way. */
function usePlayerTrouble(message: "truncate" | "line-clamp-2"): ReactNode {
	const { error } = usePlayer();
	const waiting = useWaitingForSound();
	if (error !== null) {
		return (
			<span role="alert" className="flex min-w-0 items-center gap-1.5 text-destructive">
				<TriangleAlert aria-hidden="true" className="size-3.5 shrink-0" />
				<span className={message}>{describeError(error).title}</span>
			</span>
		);
	}
	return waiting ? (
		<output className="flex items-center gap-1.5">
			<BeatLoader className="h-3" /> Loading…
		</output>
	) : null;
}

/** What the round button does now: a song that failed is tried again rather than resumed. */
function usePlayButton(): { label: string; icon: ReactNode; press: () => void } {
	const player = usePlayer();
	if (player.error !== null) {
		return {
			label: "Try again",
			icon: <RotateCw className="fill-none!" />,
			press: () => player.jumpTo(player.index),
		};
	}
	return player.playing
		? { label: "Pause", icon: <Pause />, press: player.toggle }
		: { label: "Play", icon: <Play />, press: player.toggle };
}

/** Play or pause, round and in the accent. */
function PlayButton({ size }: { size: "small" | "large" }) {
	const { label, icon, press } = usePlayButton();
	return (
		<button
			type="button"
			aria-label={label}
			onClick={press}
			className={cn(
				"press-squash touch-target grid shrink-0 place-items-center rounded-full bg-primary text-primary-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring/60 focus-visible:ring-offset-2 [&_svg]:fill-current",
				size === "small"
					? "size-9 [&_svg]:size-3.5"
					: "size-16 shadow-[0_6px_18px_-6px_var(--primary)] [&_svg]:size-6",
			)}
		>
			{icon}
		</button>
	);
}

/**
 * The small player, floating over the foot of the page above the tabs: the song's record turning,
 * its name, BPM and key, and play. Pressing the song opens Now playing; pushed aside it changes
 * song, and pulled up (`area`) it becomes Now playing.
 */
function SmallPlayer({ track, area }: { track: Track; area: RefObject<HTMLElement | null> }) {
	const song = useRef<HTMLButtonElement>(null);
	useSongSwipe(area, song);
	const trouble = usePlayerTrouble("truncate");
	const tagging = useTaggingStrip();
	const moveParts = useListMotion();
	return (
		<div ref={moveParts}>
			<section
				ref={area}
				{...LIST_EDGE}
				aria-label="Player"
				className="overflow-hidden rounded-2xl border border-foreground/10 bg-frame/95 shadow-[0_8px_24px_-8px_oklch(0_0_0/35%)] backdrop-blur-md"
			>
				{tagging && <div>{tagging}</div>}
				<div className="relative flex h-[3.625rem] items-center gap-3 pr-3 pl-2">
					{/* The song slides within its own place, not over the buttons beside it. */}
					<div className="min-w-0 flex-1 self-stretch overflow-hidden">
						<button
							ref={song}
							type="button"
							aria-label={`Open the player: ${track.title}`}
							onClick={() => setPhonePlayer({ open: true })}
							{...tourTarget("player-open")}
							className="flex h-full w-full min-w-0 items-center gap-2.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring/60 focus-visible:ring-inset"
						>
							<SongDisc track={track} className="w-[2.625rem]" />
							<Song song={track}>
								<Song.Names>
									<Song.Title className="font-semibold" />
									<SongLine className="h-4">{trouble}</SongLine>
								</Song.Names>
							</Song>
						</button>
					</div>
					<Elapsed className="text-xs" />
					<PlayButton size="small" />
					<Progress />
				</div>
			</section>
		</div>
	);
}

/** Time played and time left, at the ends of the waveform. */
function Times() {
	const { duration } = usePlayer();
	const time = usePlayerTime();
	return (
		<div className="flex justify-between font-mono text-2xs text-muted-foreground tabular-nums">
			<span>{clock(time)}</span>
			<span>−{clock(Math.max(0, duration - time))}</span>
		</div>
	);
}

/** Play in the middle, the songs either side of it, then shuffle and repeat at the ends. */
function Transport({ track }: { track: Track }) {
	const player = usePlayer();
	const cue = useTrackCues(track.id).data?.find((c) => c.main);
	const mode = "size-11 [&_svg:not([class*='size-'])]:size-5";
	return (
		<div className="grid grid-cols-[1fr_auto_1fr] items-center">
			<div className="flex items-center justify-between pr-3">
				<ShuffleButton className={mode} />
				<Button variant="ghost" className="size-11" aria-label="Previous" onClick={player.prev}>
					<SkipBack className="size-6 fill-current" />
				</Button>
				{cue && <CueButton cue={cue} className="touch-target text-2xs" />}
			</div>
			<PlayButton size="large" />
			<div className="flex items-center justify-between pl-3">
				<Button
					variant="ghost"
					className="size-11"
					aria-label="Next"
					disabled={!player.hasNext}
					onClick={player.next}
				>
					<SkipForward className="size-6 fill-current" />
				</Button>
				<RepeatButton className={mode} />
			</div>
		</div>
	);
}

/**
 * The deck seen from above: the platter with the song's record on it, the cover as its label,
 * turning while the song plays, and the tonearm, which swings onto the groove as it starts. As
 * large as the room left for it.
 */
function Turntable({ track }: { track: Track }) {
	const { playing } = usePlayer();
	return (
		<div className="[container-type:size] grid min-h-0 flex-1 place-items-center">
			<div className="relative size-[min(82cqw,94cqh)] rounded-full border border-foreground/12 bg-frame shadow-xs">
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
			className="inline-block min-w-[1.6em] rounded px-1 text-center font-semibold text-black/85"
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
				<div key={label} className="flex flex-col items-center py-1.5">
					<dd className="flex h-6 items-center font-mono font-semibold text-lg tabular-nums">
						{value}
					</dd>
					<dt className={cn(typeScale.figureCaption, "order-last text-2xs")}>{label}</dt>
				</div>
			))}
		</dl>
	);
}

/**
 * The eight hot cue pads, as on a CDJ: a set pad is lit in its colour and jumps there and plays; a
 * free one stays dark (cues are set in Grid & cues).
 */
function Pads({ cues }: { cues: readonly Cue[] }) {
	const p = usePlayer();
	return (
		<div className="grid grid-cols-4 gap-1.75">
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
							"press-squash grid h-11 place-items-center rounded-[0.5625rem] font-mono font-semibold text-[0.8125rem] outline-none focus-visible:ring-2 focus-visible:ring-ring/60",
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
		<div
			{...{ [SCREEN_SCROLLER_ATTRIBUTE]: "" }}
			className="flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain"
		>
			{saveSlot && <div className="flex h-11 shrink-0 items-center px-3">{saveSlot}</div>}
			<DeckEditor track={track} />
		</div>
	);
}

/** Marks the parts of Now playing that keep their place in mind as what it shows changes. */
const PART = "data-player-part";

/**
 * Turns Now playing between its record, its deck and its queue: the parts both have travel to
 * their new places, and what is new fades in. `turn` changes what it shows.
 */
function useTurning(view: PhonePlayerView) {
	const player = useRef<HTMLDivElement>(null);
	const before = useRef<Map<Element, number> | null>(null);
	const parts = () => [...(player.current?.querySelectorAll(`[${PART}]`) ?? [])];
	const turn = (next: PhonePlayerView) => {
		before.current = new Map(parts().map((part) => [part, part.getBoundingClientRect().top]));
		setPhonePlayer({ view: next });
	};
	// biome-ignore lint/correctness/useExhaustiveDependencies: moves once what it shows has changed
	useLayoutEffect(() => {
		const was = before.current;
		before.current = null;
		if (was === null || reducedMotion()) {
			return;
		}
		for (const part of parts()) {
			const top = was.get(part);
			part.animate(
				top === undefined
					? { opacity: [0, 1] }
					: { translate: [`0 ${top - part.getBoundingClientRect().top}px`, "0 0"] },
				TRAVEL_MOTION,
			);
		}
	}, [view]);
	return { player, turn };
}

/** The player's top line: close, and what it shows instead. */
function TopLine({
	track,
	order,
	onTurn,
}: {
	track: Track;
	order: readonly number[];
	onTurn: (view: PhonePlayerView) => void;
}) {
	const { view } = usePhonePlayer();
	return (
		<header className="flex h-12 shrink-0 items-center justify-between px-4">
			<RoundButton
				label="Close the player"
				tour="player-close"
				onPress={() => setPhonePlayer({ open: false })}
			>
				<ChevronDown />
			</RoundButton>
			<span className="flex items-center gap-2">
				<RoundButton
					label="Grid & cues"
					pressed={view === "deck"}
					onPress={() => onTurn(view === "deck" ? "cover" : "deck")}
				>
					<Grid3x3 />
				</RoundButton>
				<RoundButton
					label="Up next"
					pressed={view === "queue"}
					onPress={() => onTurn(view === "queue" ? "cover" : "queue")}
				>
					<ListMusic />
				</RoundButton>
				<RoundButton
					label={`More for ${track.title}`}
					onPress={() =>
						openPhoneMenu({ kind: "songs", menu: { tracks: [track], label: track.title, order } })
					}
				>
					<Ellipsis />
				</RoundButton>
			</span>
		</header>
	);
}

/** The song's name and who made it, each opening its own page; or why it cannot be heard. */
function SongTitle({ track, order }: { track: Track; order: readonly number[] }) {
	const detail = useDetail();
	const trouble = usePlayerTrouble("line-clamp-2");
	const open = (view: DetailView) => {
		setPhonePlayer({ open: false });
		detail.open(view);
	};
	const link =
		"min-h-11 min-w-11 truncate rounded-md px-1 outline-none active:opacity-50 focus-visible:ring-2 focus-visible:ring-ring/60";
	return (
		<div {...{ [PART]: "" }} className="shrink-0 px-4 pt-1">
			<button
				type="button"
				aria-label={`Details of ${track.title}`}
				onClick={() => open({ kind: "song", trackId: track.id, list: order })}
				className={cn(
					typeScale.screenTitle,
					"mx-auto flex h-12 max-w-full items-end px-1 pb-0.5 outline-none active:opacity-50 focus-visible:ring-2 focus-visible:ring-ring/60",
				)}
			>
				<Marquee className="py-1">{track.title}</Marquee>
			</button>
			{/* As tall with a message as with the names, so nothing under it moves; over the parts either
			    side, which its reach runs into. */}
			<div className="relative -mt-1 -mb-2 flex h-11 items-center justify-center text-muted-foreground text-sm">
				{trouble ?? (
					<>
						{splitNames(track.artist).map((name, at, names) => (
							<button
								key={name}
								type="button"
								className={link}
								onClick={() => open({ kind: "artist", name })}
							>
								{name}
								{at < names.length - 1 && ","}
							</button>
						))}
						{track.album !== "" && (
							<>
								<span aria-hidden="true">·</span>
								<button
									type="button"
									className={link}
									onClick={() => open({ kind: "album", key: albumKey(track.artist, track.album) })}
								>
									{track.album}
								</button>
							</>
						)}
					</>
				)}
			</div>
		</div>
	);
}

/** What was just done in the player, over the foot of what is above it: the queue, the song's name. */
function PlayerUndo() {
	return (
		<div className="relative z-10 h-0 shrink-0">
			<div className="absolute inset-x-3 bottom-2">
				<PhoneUndo />
			</div>
		</div>
	);
}

/**
 * Now playing: a whole turntable. The record turns with the cover as its label, under it the
 * song's name, its BPM, key and last cue, the waveform with its lettered cues, the eight cue pads
 * and the transport. Grid & cues swaps the turntable for the grid and cue editor, Up next for the queue.
 */
function FullPlayer({ track }: { track: Track }) {
	const { queue } = usePlayer();
	const { view } = usePhonePlayer();
	const { player, turn } = useTurning(view);
	const [slot, setSlot] = useState<HTMLElement | null>(null);
	const analysis = useTrackAnalysis(track.id).data ?? null;
	const cues = useTrackCues(track.id).data ?? [];
	const order = queue.map((t) => t.id);
	const song = useRef<HTMLDivElement>(null);
	useSongSwipe(song, song);
	const part = { [PART]: "" };
	const cover = view === "cover";
	return (
		<SaveSlotContext.Provider value={slot}>
			<TrackOrderContext.Provider value={order}>
				{/* A song dragged in the queue keeps its new place when the finger slips off the list. */}
				<div ref={player} {...DROP_HOLD} className="flex min-h-0 flex-1 flex-col">
					<TopLine track={track} order={order} onTurn={turn} />
					{view === "deck" && (
						<div key="deck" {...part} className="flex min-h-0 flex-1 flex-col">
							<Deck
								track={track}
								saveSlot={
									// A song not analyzed yet has nothing to save: its state takes the whole deck.
									analysis && (
										<div
											ref={setSlot}
											className="dark no-scrollbar flex h-full min-w-0 items-center gap-2 overflow-x-auto text-neutral-200 text-xs [&_button]:touch-target [&_button]:h-8 [&_button]:px-3"
										/>
									)
								}
							/>
						</div>
					)}
					{view === "queue" && (
						<div
							key="queue"
							{...part}
							{...DRAG_SCROLL}
							{...{ [SCREEN_SCROLLER_ATTRIBUTE]: "" }}
							className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-2"
						>
							<UpNext nowPlaying={false} />
						</div>
					)}
					{!cover && <PlayerUndo />}
					{/* The song, pushed aside for the next or the previous one: its record, and its name. */}
					<div ref={song} className={cn("flex flex-col", cover ? "min-h-0 flex-1" : "shrink-0")}>
						{cover && (
							<div {...part} className="flex min-h-0 flex-1 flex-col pt-2">
								<Turntable track={track} />
							</div>
						)}
						<SongTitle track={track} order={order} />
					</div>
					{cover && <PlayerUndo />}
					<div className="shrink-0 space-y-3 px-4 pt-3 pb-[max(env(safe-area-inset-bottom),1rem)]">
						{cover && (
							<div {...part}>
								<Readouts track={track} cues={cues} />
							</div>
						)}
						<div {...part} className="space-y-1.5">
							<div className="flex h-12 items-center">
								<SeekBar analysis={analysis} cues={cues} className="h-full" />
							</div>
							<Times />
						</div>
						{cover && (
							<div {...part}>
								<Pads cues={cues} />
							</div>
						)}
						<div {...part}>
							<Transport track={track} />
						</div>
					</div>
				</div>
			</TrackOrderContext.Provider>
		</SaveSlotContext.Provider>
	);
}

/**
 * Pulls Now playing up out of the small player on `bar` with a finger, the way it is pulled back
 * down. Let go far enough, or flung, it goes on to the top; otherwise it sinks back into the bar.
 */
function usePlayerRaise(bar: RefObject<HTMLElement | null>, onLowered: () => void) {
	const sheet = useRef<HTMLElement>(null);
	const [raising, setRaising] = useState(false);
	/** Where the bar was as the finger took it: it moves along. */
	const barTop = useRef(0);
	useTouchSwipe(bar, {
		ways: ["up"],
		distance: PULL_SHEET,
		onMove: (_axis, offset) => {
			if (!bar.current) {
				return;
			}
			if (!raising) {
				barTop.current = bar.current.getBoundingClientRect().top;
				// There in the frame the finger first moves it.
				flushSync(() => setRaising(true));
			}
			if (sheet.current) {
				raiseSheet(sheet.current, bar.current, barTop.current, -offset);
			}
		},
		onRelease: (verdict) => {
			const opens = verdict.result === "commit";
			if (bar.current) {
				letGoOfBar(bar.current, barTop.current, opens);
			}
			if (opens) {
				setPhonePlayer({ open: true });
				setRaising(false);
			} else if (sheet.current) {
				lowerSheet(sheet.current, barTop.current)
					.then(() => {
						setRaising(false);
						onLowered();
					})
					// A finger or a press took it up again first.
					.catch(() => undefined);
			}
		},
	});
	return { sheet, raising };
}

/** The player on a phone: a small one floating above the tabs, and Now playing, which rises over the app. */
export function PhonePlayer() {
	const track = useCurrentTrack();
	const open = usePhonePlayer().open && track !== null;
	if (track === null) {
		return null;
	}
	return <PlayerOf track={track} open={open} />;
}

function PlayerOf({ track, open }: { track: Track; open: boolean }) {
	const { drawn, gone } = useSheetPresence(open);
	const bar = useRef<HTMLElement>(null);
	const { sheet, raising } = usePlayerRaise(bar, gone);
	const small = useRef<HTMLDivElement>(null);
	// It stands on the tabs, so the tagging strip opens over what was there.
	useFootGlide(small, true, { motion: popMotion });
	return (
		<>
			{/* Goes as the big one covers it, and is there again as that one sinks back. */}
			<div
				ref={small}
				className={cn(
					// Over the sheet while it is pulled up, and until it has gone into it.
					"relative z-50 transition-opacity motion-leave motion-reduce:transition-none",
					open && "opacity-0",
				)}
				inert={open}
			>
				<SmallPlayer track={track} area={bar} />
			</div>
			{(drawn || raising) && (
				<PhoneSheet
					open={open}
					raising={raising && !open}
					sheetRef={sheet}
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
