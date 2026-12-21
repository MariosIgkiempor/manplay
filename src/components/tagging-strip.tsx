import { useQueryClient } from "@tanstack/react-query";
import { PopoverTrigger } from "@ui-sdk/react/popover";
import { Check, ChevronLeft, ChevronRight, Headphones, Keyboard, X } from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { Caps } from "#/components/key-recorder.tsx";
import { TagName } from "#/components/tag-icon.tsx";
import { TagKeyCard, useTagList } from "#/components/tag-key-settings.tsx";
import { Button } from "#/components/ui/button.tsx";
import { usePlayer } from "#/context/player-context.ts";
import { type Tag, type Track, trackCues } from "#/lib/api.ts";
import { nextIndex } from "#/lib/audio-engine.ts";
import { cuesKey, useTracks } from "#/lib/queries.ts";
import { chordLabel, chordParts } from "#/lib/shortcuts.ts";
import {
	previewPoint,
	sessionProgress,
	stopTagging,
	type TaggingSession,
	useTaggingSession,
} from "#/lib/tagging-session.ts";
import { tourTarget } from "#/lib/tutorial-script.ts";
import { useTouch } from "#/lib/use-phone-layout.ts";
import {
	useBindings,
	useMacLabels,
	useShortcut,
	useShortcutHint,
	useShortcutLabel,
} from "#/lib/use-shortcuts.ts";
import { useTagKeys, useToggleTag } from "#/lib/use-tag-keys.ts";
import { cn } from "#/lib/utils.ts";

const hasTag = (track: Track, name: string) =>
	track.tags.some((t) => t.toLowerCase() === name.toLowerCase());

/**
 * While tagging, each of the session's songs starts where it says the most (see `previewPoint`),
 * its cues read as it loads; the song after it has its cues read ahead.
 */
function useSessionStart(session: TaggingSession, next: Track | undefined) {
	const player = usePlayer();
	const queryClient = useQueryClient();
	const { setStartPoint } = player;
	useEffect(() => {
		const ids = new Set(session.ids);
		setStartPoint(async (track, duration) => {
			if (!ids.has(track.id)) {
				return null;
			}
			const cues = await queryClient
				.ensureQueryData({ queryKey: cuesKey(track.id), queryFn: () => trackCues(track.id) })
				.catch(() => []);
			return previewPoint(cues, duration);
		});
		return () => setStartPoint(null);
	}, [session, setStartPoint, queryClient]);
	const nextId = next?.id ?? null;
	useEffect(() => {
		if (nextId !== null) {
			void queryClient
				.prefetchQuery({ queryKey: cuesKey(nextId), queryFn: () => trackCues(nextId) })
				.catch(() => {});
		}
	}, [nextId, queryClient]);
}

/**
 * `tags` with the most used first, each in the place it had when the session first showed it: its
 * count changes as it is tapped, and a chip that moved would put the next tap on another tag.
 */
function useSettledOrder(tags: readonly Tag[]): Tag[] {
	const seats = useRef(new Map<Tag["id"], number>());
	const unseated = tags.filter((tag) => !seats.current.has(tag.id));
	for (const tag of unseated.sort((a, b) => b.trackCount - a.trackCount)) {
		seats.current.set(tag.id, seats.current.size);
	}
	const seatOf = (tag: Tag) => seats.current.get(tag.id) ?? 0;
	return [...tags].sort((a, b) => seatOf(a) - seatOf(b));
}

/** A tag as a chip: lit while the song has it, pressed to turn it on or off; its key beside it. */
function TagChip({
	tag,
	on,
	chord,
	still,
	onToggle,
}: {
	tag: Tag;
	on: boolean;
	chord: string | null;
	/** Stays as wide when lit, as the chips after it would move from under the finger. */
	still: boolean;
	onToggle: () => void;
}) {
	return (
		<button
			type="button"
			aria-pressed={on}
			data-hint={on ? `Take ${tag.name} off` : `Tag ${tag.name}`}
			onClick={onToggle}
			className={cn(
				"press-squash flex h-7 pointer-coarse:h-10 pointer-coarse:px-3.5 shrink-0 items-center gap-1.5 rounded-full border pr-2.5 pl-1 text-xs outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring/60",
				chord === null && "pl-2.5",
				on
					? "border-primary/60 bg-primary/15 text-foreground"
					: "border-foreground/10 text-muted-foreground hover:bg-muted hover:text-foreground",
			)}
		>
			{chord !== null && (
				<kbd
					className={cn(
						"grid h-5 min-w-5 place-items-center rounded-full px-1 font-sans text-3xs tabular-nums",
						on ? "bg-primary text-primary-foreground" : "bg-foreground/[0.07]",
					)}
				>
					{chord}
				</kbd>
			)}
			<TagName name={tag.name} section="tagging" />
			{on && chord === null && !still && <X className="size-3" />}
			{on && chord !== null && <Check className="size-3 text-primary" />}
		</button>
	);
}

/** The strip's chips: the tags with keys, then the song's other tags, then giving a tag a key. */
function Chips({ track }: { track: Track }) {
	const tags = useTagList();
	const keys = useTagKeys();
	const mac = useMacLabels();
	const toggle = useToggleTag();
	const [adding, setAdding] = useState(false);
	const touch = useTouch();
	const keyed = tags
		.flatMap((tag) => {
			const chord = keys.get(tag.id);
			return chord ? [{ tag, chord }] : [];
		})
		.sort((a, b) => a.chord.localeCompare(b.chord));
	const keyedIds = new Set(keyed.map((k) => k.tag.id));
	// With a finger there are no keys: every tag is a chip.
	const settled = useSettledOrder(tags);
	const others = touch
		? settled.filter((tag) => !keyedIds.has(tag.id))
		: tags.filter((tag) => !keyedIds.has(tag.id) && hasTag(track, tag.name));
	return (
		<div className="flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto py-1 [scrollbar-width:none] max-sm:order-last max-sm:basis-full">
			{keyed.map(({ tag, chord }) => (
				<TagChip
					key={tag.id}
					tag={tag}
					on={hasTag(track, tag.name)}
					chord={chordLabel(chord, mac)}
					still={touch}
					onToggle={() => toggle(tag.id, [track.id])}
				/>
			))}
			{others.map((tag) => (
				<TagChip
					key={tag.id}
					tag={tag}
					on={hasTag(track, tag.name)}
					chord={null}
					still={touch}
					onToggle={() => toggle(tag.id, [track.id])}
				/>
			))}
			{!touch && (
				<TagKeyCard
					open={adding}
					onOpenChange={setAdding}
					align="start"
					trigger={
						<PopoverTrigger
							render={<Button type="button" size="xs" variant="ghost" />}
							aria-label="Give a tag a key"
							data-hint="Give a tag a key, to tag with one press"
							{...tourTarget("tagging-key")}
						>
							<Keyboard /> {keyed.length === 0 ? "Give a tag a key" : "Key"}
						</PopoverTrigger>
					}
				/>
			)}
		</div>
	);
}

/** Where the session is, and the keys that move through it. */
function TaggingBar({
	track,
	progress,
}: {
	track: Track;
	progress: { at: number; total: number; left: number };
}) {
	const player = usePlayer();
	const mac = useMacLabels();
	const anyTag = useShortcutLabel("addPlaying");
	const nextKey = useBindings().get("taggingNext")?.[0];
	const touch = useTouch();
	const next = () => (progress.left === 0 ? stopTagging() : player.next());
	useShortcut("taggingNext", next);
	useShortcut("taggingPrev", player.prev);
	const nextHint = useShortcutHint("taggingNext", progress.left === 0 ? "Finish" : "Next song");
	const prevHint = useShortcutHint("taggingPrev", "Back a song");
	return (
		<div
			className="fold-in flex min-h-11 items-center gap-x-3 px-3 max-sm:border-b max-sm:border-hairline max-sm:flex-wrap max-sm:justify-between"
			{...tourTarget("tagging-strip")}
		>
			<span className="flex shrink-0 items-center gap-2 text-sm">
				<Headphones className="size-4 text-primary" />
				<span className="font-medium">Tagging</span>
				<span className="text-muted-foreground text-xs tabular-nums">
					{progress.at} of {progress.total}
				</span>
			</span>
			<Chips track={track} />
			{anyTag && (
				<span className="hidden shrink-0 items-center gap-1 text-muted-foreground text-xs xl:flex">
					<Caps caps={[anyTag]} /> any tag
				</span>
			)}
			<span className="flex shrink-0 items-center gap-0.5">
				<Button
					type="button"
					size="icon-sm"
					variant="ghost"
					aria-label="Back a song"
					data-hint={prevHint}
					disabled={progress.at === 1}
					onClick={player.prev}
				>
					<ChevronLeft />
				</Button>
				<Button type="button" size="sm" variant="secondary" data-hint={nextHint} onClick={next}>
					{progress.left === 0 ? "Finish" : "Next"}
					{nextKey && !touch && <Caps caps={chordParts(nextKey, mac)} />}
					{progress.left > 0 && <ChevronRight />}
				</Button>
				<Button
					type="button"
					size="sm"
					variant="ghost"
					data-hint="Stop tagging; the song plays on"
					onClick={stopTagging}
					{...tourTarget("tagging-done")}
				>
					Done
				</Button>
			</span>
		</div>
	);
}

/**
 * The strip above the player while tagging while listening: the playing song's tags as chips
 * (the tags with keys first, each lit while the song has it), how far through the songs it is,
 * and Next and Back. It goes when the session ends or something else is played.
 */
export function TaggingStrip() {
	const session = useTaggingSession();
	const player = usePlayer();
	const tracks = useTracks();
	const progress = session && sessionProgress(session, player.queue, player.index);
	// Once one of the songs has played, playing something else ends the session.
	const seen = useRef<TaggingSession | null>(null);
	if (progress) {
		seen.current = session;
	}
	const strayed = session !== null && seen.current === session && progress === null;
	useEffect(() => {
		if (strayed) {
			stopTagging();
		}
	}, [strayed]);
	if (!session || !progress || !player.current) {
		return null;
	}
	const fresh = tracks.data?.find((t) => t.id === player.current?.id) ?? player.current;
	return (
		<Session
			session={session}
			next={
				player.queue[nextIndex(player.queue.length, player.index, player.repeat, "ended") ?? -1]
			}
		>
			<TaggingBar track={fresh} progress={progress} />
		</Session>
	);
}

function Session({
	session,
	next,
	children,
}: {
	session: TaggingSession;
	next: Track | undefined;
	children: ReactNode;
}) {
	useSessionStart(session, next);
	return children;
}
