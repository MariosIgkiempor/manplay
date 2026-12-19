import { ChevronDown, Ellipsis, Pause, Play, SkipBack, SkipForward } from "lucide-react";
import { type ReactNode, type RefObject, useRef, useState } from "react";
import { AddToPlaylistMenu } from "#/components/add-to-playlist-menu.tsx";
import { AlbumArt } from "#/components/album-art.tsx";
import { ArtistLinks } from "#/components/artist-links.tsx";
import { DeckEditor } from "#/components/grid-editor.tsx";
import { MoreButton } from "#/components/more-button.tsx";
import { PhoneSheet, useSheetPresence } from "#/components/phone/phone-sheet.tsx";
import { CueButton, SeekBar, useCurrentTrack } from "#/components/player-bar.tsx";
import { RepeatButton, ShuffleButton } from "#/components/player-modes.tsx";
import { TaggingStrip } from "#/components/tagging-strip.tsx";
import { Button } from "#/components/ui/button.tsx";
import { UpNext } from "#/components/up-next.tsx";
import { Segmented } from "#/components/view-toggle.tsx";
import { KeyChip } from "#/components/vinyl/key-chip.tsx";
import { useDetail } from "#/context/detail-context.ts";
import { usePlayer, usePlayerTime } from "#/context/player-context.ts";
import { SaveSlotContext } from "#/context/status-context.ts";
import { TrackOrderContext } from "#/context/track-order.ts";
import type { Track } from "#/lib/api.ts";
import { clock } from "#/lib/format.ts";
import { formatBpm } from "#/lib/musical-key.ts";
import { type PhonePlayerView, setPhonePlayer, usePhonePlayer } from "#/lib/phone-player-open.ts";
import { useTrackCues } from "#/lib/queries.ts";
import type { Way } from "#/lib/touch-swipe.ts";
import { PUSH_SONG, useSwipeAway } from "#/lib/use-swipe-away.ts";
import { follow, snapBack, useTouchSwipe } from "#/lib/use-touch-swipe.ts";
import { useTrackAnalysis } from "#/lib/use-track-analysis.ts";

/** How far through the song it is, as a line along the small player's top edge. */
function Progress() {
	const { duration } = usePlayer();
	const time = usePlayerTime();
	const share = duration > 0 ? Math.min(1, time / duration) : 0;
	return (
		<div aria-hidden="true" className="h-0.5 bg-muted">
			<div className="h-full origin-left bg-primary" style={{ transform: `scaleX(${share})` }} />
		</div>
	);
}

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

/**
 * The small player above the tabs: pressing the song opens the full one, and so does pushing it
 * up; pushed aside it changes song.
 */
function SmallPlayer({ track }: { track: Track }) {
	const player = usePlayer();
	const area = useRef<HTMLElement>(null);
	const song = useRef<HTMLButtonElement>(null);
	useSongSwipe(area, song, () => setPhonePlayer({ open: true }));
	return (
		<section ref={area} aria-label="Player" className="shrink-0 border-hairline border-t bg-canvas">
			<Progress />
			<TaggingStrip />
			<div className="flex h-14 items-center gap-1 pr-2 pl-3">
				{/* The song slides within its own place, not over the buttons beside it. */}
				<div className="min-w-0 flex-1 overflow-hidden">
					<button
						ref={song}
						type="button"
						aria-label={`Open the player: ${track.title}`}
						onClick={() => setPhonePlayer({ open: true })}
						className="flex w-full min-w-0 items-center gap-3 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring/60 focus-visible:ring-inset"
					>
						<AlbumArt trackId={track.id} className="size-10 shrink-0 rounded-md" />
						<span className="min-w-0">
							<span className="block truncate font-medium text-sm">{track.title}</span>
							<span className="block truncate text-muted-foreground text-xs">
								{player.error ?? track.artist}
							</span>
						</span>
					</button>
				</div>
				<Button
					variant="ghost"
					className="size-11"
					aria-label={player.playing ? "Pause" : "Play"}
					onClick={player.toggle}
				>
					{player.playing ? <Pause className="size-5" /> : <Play className="size-5" />}
				</Button>
				<Button
					variant="ghost"
					className="size-11"
					aria-label="Next"
					disabled={!player.hasNext}
					onClick={player.next}
				>
					<SkipForward className="size-5" />
				</Button>
			</div>
		</section>
	);
}

/** Time played and time left, at the ends of the seek bar. */
function Times() {
	const { duration } = usePlayer();
	const time = usePlayerTime();
	return (
		<div className="flex justify-between font-mono text-muted-foreground text-xs tabular-nums">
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
			<div className="flex items-center gap-2">
				<Button variant="ghost" className="size-14" aria-label="Previous" onClick={player.prev}>
					<SkipBack className="size-6" />
				</Button>
				<Button
					className="size-16 rounded-full"
					aria-label={player.playing ? "Pause" : "Play"}
					onClick={player.toggle}
				>
					{player.playing ? <Pause className="size-7" /> : <Play className="size-7" />}
				</Button>
				{cue && <CueButton cue={cue} />}
				<Button
					variant="ghost"
					className="size-14"
					aria-label="Next"
					disabled={!player.hasNext}
					onClick={player.next}
				>
					<SkipForward className="size-6" />
				</Button>
			</div>
			<RepeatButton className={mode} />
		</div>
	);
}

/** BPM and key, the two figures a DJ checks before mixing a song: BPM in mono, the key on its chip. */
function TempoKey({ track }: { track: Track }) {
	return (
		<p className="flex shrink-0 items-center gap-3 whitespace-nowrap text-sm">
			{track.bpm !== null && (
				<span className="font-mono tabular-nums">
					<span className="font-semibold">{formatBpm(track.bpm)}</span>{" "}
					<span className="text-muted-foreground text-xs">BPM</span>
				</span>
			)}
			{track.key !== null && <KeyChip musicalKey={track.key} className="text-xs" />}
		</p>
	);
}

/** The song's cover, as large as there is room for. */
function Cover({ track }: { track: Track }) {
	return (
		<div className="grid min-h-0 flex-1 place-items-center px-8 py-4">
			<AlbumArt
				trackId={track.id}
				className="aspect-square max-h-full w-full max-w-80 rounded-xl shadow-2xl"
			/>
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
	return (
		<SaveSlotContext.Provider value={slot}>
			<TrackOrderContext.Provider value={order}>
				<header className="flex h-12 shrink-0 items-center justify-between px-2">
					<Button
						variant="ghost"
						className="size-11"
						aria-label="Close the player"
						onClick={() => setPhonePlayer({ open: false })}
					>
						<ChevronDown className="size-5" />
					</Button>
					<Segmented<PhonePlayerView>
						ruled={false}
						compact={false}
						value={view}
						onChange={(next) => setPhonePlayer({ view: next })}
						label="What the player shows"
						items={[
							{ value: "cover", label: "Cover" },
							{ value: "deck", label: "Grid & cues" },
							{ value: "queue", label: "Up next" },
						]}
					/>
					<AddToPlaylistMenu tracks={[track]} label={track.title}>
						<MoreButton label={`More for ${track.title}`} icon={<Ellipsis />} />
					</AddToPlaylistMenu>
				</header>
				{view === "deck" && (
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
				{/* The song, pushed aside for the next or the previous one: its cover, and its name. */}
				{view === "queue" && (
					<div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 py-2">
						<UpNext nowPlaying={false} />
					</div>
				)}
				<div ref={song} className={view === "cover" ? "flex min-h-0 flex-1 flex-col" : "shrink-0"}>
					{view === "cover" && <Cover track={track} />}
					<div className="flex items-end justify-between gap-3 px-5 pt-4">
						<div className="min-w-0">
							<button
								type="button"
								onClick={() => {
									setPhonePlayer({ open: false });
									detail.open({ kind: "song", trackId: track.id, list: order });
								}}
								className="block max-w-full truncate text-left font-semibold text-lg"
							>
								{track.title}
							</button>
							<div className="truncate text-muted-foreground text-sm">
								{player.error ?? <ArtistLinks artist={track.artist} />}
							</div>
						</div>
						<TempoKey track={track} />
					</div>
				</div>
				<div className="shrink-0 space-y-4 px-5 pt-4 pb-[calc(env(safe-area-inset-bottom)+1.25rem)]">
					<div className="space-y-1">
						<div className="flex h-9 items-center">
							<SeekBar analysis={analysis} cues={cues} />
						</div>
						<Times />
					</div>
					<Transport track={track} />
				</div>
			</TrackOrderContext.Provider>
		</SaveSlotContext.Provider>
	);
}

/** The player on a phone: a small one above the tabs, and a full one that rises over the app. */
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
				>
					<FullPlayer track={track} />
				</PhoneSheet>
			)}
		</>
	);
}
