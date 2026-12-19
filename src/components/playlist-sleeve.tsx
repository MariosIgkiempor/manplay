import { Pause, Play } from "lucide-react";
import { useMemo } from "react";
import { AlbumArt } from "#/components/album-art.tsx";
import { Disc } from "#/components/vinyl/disc.tsx";
import { KeyChip } from "#/components/vinyl/key-chip.tsx";
import { usePlayer } from "#/context/player-context.ts";
import { groupAlbums } from "#/lib/albums.ts";
import type { Track } from "#/lib/api.ts";
import { PAGE_SIDES } from "#/lib/page-layout.ts";
import { typeScale } from "#/lib/type-scale.ts";
import { cn } from "#/lib/utils.ts";
import { FIGURE } from "#/lib/vinyl.ts";

/** Each song's BPM as a list shows it, rounded; null where it is not known. */
const bpmOf = (t: Track): number | null => (t.bpm === null ? null : Math.round(t.bpm));

/**
 * The sides a set of `count` songs takes, four to a side: "Side A", "Sides A–E". A set longer than
 * the alphabet says A–Z, where `sideNumber` starts again at A.
 */
function sidesOf(count: number): string {
	const last = String.fromCharCode(65 + Math.min(25, Math.floor((count - 1) / 4)));
	return last === "A" ? "Side A" : `Sides A–${last}`;
}

/** Fewer than this many songs get a dot each on the flow line; more would blur into it. */
const DOTS_UP_TO = 48;

/**
 * Where each song sits on the flow line, in a 100 by 100 box: across in order, up by BPM. Songs
 * without a BPM have no place and break the line.
 */
function flowPoints(bpms: readonly (number | null)[]): ({ x: number; y: number } | null)[] {
	const known = bpms.filter((b) => b !== null);
	const low = Math.min(...known);
	const high = Math.max(...known);
	return bpms.map((b, i) => {
		if (b === null) {
			return null;
		}
		const x = bpms.length === 1 ? 50 : (i / (bpms.length - 1)) * 100;
		const y = high === low ? 50 : 100 - ((b - low) / (high - low)) * 100;
		return { x, y };
	});
}

/**
 * The BPM of every song in the playlist's order, as one line across the set, with the playing
 * song's dot (`playing`, its place) larger.
 */
function BpmFlow({ bpms, playing }: { bpms: readonly (number | null)[]; playing: number }) {
	const points = flowPoints(bpms);
	const path = points
		.map((p, i) => (p === null ? "" : `${points[i - 1] ? "L" : "M"}${p.x} ${p.y}`))
		.join(" ");
	// The range and both ends are said in words above it, so a screen reader skips the drawing.
	return (
		<div aria-hidden="true" className="relative mt-4 h-11 text-primary">
			<svg
				aria-hidden="true"
				viewBox="0 0 100 100"
				preserveAspectRatio="none"
				className="absolute inset-0 size-full overflow-visible"
			>
				<path
					d={path}
					fill="none"
					stroke="currentColor"
					strokeWidth={2}
					strokeLinejoin="round"
					strokeLinecap="round"
					vectorEffect="non-scaling-stroke"
				/>
			</svg>
			{bpms.length <= DOTS_UP_TO &&
				points.map(
					(p, i) =>
						p && (
							<span
								// biome-ignore lint/suspicious/noArrayIndexKey: a song's place in the set is its key here.
								key={i}
								className={cn(
									"absolute -translate-x-1/2 -translate-y-1/2 rounded-full bg-current",
									i === playing ? "size-2.5 ring-2 ring-well" : "size-1.5",
								)}
								style={{ left: `${p.x}%`, top: `${p.y}%` }}
							/>
						),
				)}
		</div>
	);
}

/** How the set opens and closes: the first and last song's BPM and key, as far as they are known. */
function OpensCloses({ first, last }: { first: Track; last: Track }) {
	const end = (t: Track) => (
		<>
			{bpmOf(t) !== null && <span className={FIGURE}>{bpmOf(t)} BPM</span>}
			{t.key && <KeyChip musicalKey={t.key} />}
		</>
	);
	if (bpmOf(first) === null && !first.key && bpmOf(last) === null && !last.key) {
		return null;
	}
	return (
		<p className="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-muted-foreground text-sm">
			<span>Opens at</span>
			{end(first)}
			<span aria-hidden="true">·</span>
			<span>closes at</span>
			{end(last)}
		</p>
	);
}

/**
 * The top of a playlist's well, shaped like a record sleeve: the cover with its record sliding
 * out, the sides it takes and its BPM range, how it opens and closes, the BPM of every song as
 * one line, and Play. `songs` is the playlist's own order; `shown` is the order the list shows,
 * which Play plays and whose first album is the cover, as in the header.
 */
export function PlaylistSleeve({
	name,
	songs,
	shown,
}: {
	name: string;
	songs: readonly Track[];
	shown: readonly Track[];
}) {
	const player = usePlayer();
	const cover = useMemo(() => groupAlbums(shown)[0]?.coverTrackId, [shown]);
	const bpms = useMemo(() => songs.map(bpmOf), [songs]);
	const known = bpms.filter((b) => b !== null);
	const low = Math.min(...known);
	const high = Math.max(...known);
	const first = songs[0];
	const last = songs.at(-1);
	const fromHere = player.current !== null && songs.some((t) => t.id === player.current?.id);
	const pausing = fromHere && player.playing;
	return (
		<section
			aria-label={`${name}, ${sidesOf(songs.length)}`}
			className={cn(
				PAGE_SIDES,
				"grid grid-cols-[auto_minmax(0,1fr)] items-end gap-x-14 border-hairline border-b py-6 sm:gap-x-20",
			)}
		>
			<div className="group/sleeve relative w-28 sm:w-36">
				<Disc
					label={cover === undefined ? "blank" : { cover }}
					spin={pausing}
					className="absolute top-[3%] left-[3%] w-[94%] translate-x-[30%] rotate-[30deg] transition-[translate] motion-leave group-hover/sleeve:motion-pop motion-safe:group-hover/sleeve:translate-x-[40%]"
				/>
				{cover === undefined ? (
					<div className="relative aspect-square w-full rounded-md border border-hairline bg-muted shadow-sm" />
				) : (
					<AlbumArt
						trackId={cover}
						className="relative w-full rounded-md border border-hairline shadow-black/40 shadow-sm"
					/>
				)}
				<button
					type="button"
					aria-label={pausing ? `Pause ${name}` : `Play ${name}`}
					className="press-squash absolute right-2 bottom-2 flex size-10 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-lg outline-none focus-visible:ring-2 focus-visible:ring-ring [&_svg]:fill-current"
					onClick={() => (fromHere ? player.toggle() : player.play(shown, 0))}
				>
					{pausing ? <Pause className="size-4" /> : <Play className="size-4" />}
				</button>
			</div>
			<div className="min-w-0">
				<p className={cn(typeScale.eyebrow, "mb-2 text-primary")}>
					{sidesOf(songs.length)}
					{known.length > 0 && (
						<>
							{" · "}
							{low === high ? low : `${low}–${high}`} BPM
						</>
					)}
				</p>
				{first && last && songs.length > 1 && <OpensCloses first={first} last={last} />}
				{known.length > 1 && (
					<BpmFlow bpms={bpms} playing={songs.findIndex((t) => t.id === player.current?.id)} />
				)}
			</div>
		</section>
	);
}
