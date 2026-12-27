import { useQueryClient } from "@tanstack/react-query";
import { PopoverTrigger } from "@ui-sdk/react/popover";
import { Check, ChevronLeft, ChevronRight, Headphones, Keyboard, X } from "lucide-react";
import { type ReactNode, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Caps } from "#/components/key-recorder.tsx";
import { TagName } from "#/components/tag-icon.tsx";
import { TagKeyCard, useTagList } from "#/components/tag-key-settings.tsx";
import { Button } from "#/components/ui/button.tsx";
import { usePlayer } from "#/context/player-context.ts";
import { type Tag, type Track, trackCues } from "#/lib/api.ts";
import { nextIndex } from "#/lib/audio-engine.ts";
import { useListMotion } from "#/lib/list-motion.ts";
import { cuesKey, useTracks } from "#/lib/queries.ts";
import { chordLabel, chordParts } from "#/lib/shortcuts.ts";
import { TAG_SEP } from "#/lib/tag-tree.ts";
import {
	previewPoint,
	sessionProgress,
	stopTagging,
	stripChips,
	type TaggingSession,
	useTaggingSession,
} from "#/lib/tagging-session.ts";
import { tourTarget } from "#/lib/tutorial-script.ts";
import { usePhoneLayout, useTouch } from "#/lib/use-phone-layout.ts";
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

/** A tag as a chip: lit while the song has it, pressed to turn it on or off; its key beside it. */
function TagChip({
	tag,
	on,
	chord,
	onToggle,
}: {
	tag: Tag;
	on: boolean;
	chord: string | null;
	onToggle: () => void;
}) {
	return (
		<button
			type="button"
			aria-pressed={on}
			data-hint={on ? `Take ${tag.name} off` : `Tag ${tag.name}`}
			onClick={onToggle}
			className={cn(
				"press-squash touch-target flex h-7 pointer-coarse:h-10 pointer-coarse:px-3.5 shrink-0 items-center gap-1.5 rounded-full border pr-2.5 pl-1 text-xs outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring/60",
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
			{on && chord === null && <X className="size-3" />}
			{on && chord !== null && <Check className="size-3 text-primary" />}
		</button>
	);
}

/**
 * The strip's chips: the song's tags, then the others to put on it (the tags with keys; with a
 * finger, which has no keys, every tag), then giving a tag a key. A chip slides to the front as its
 * tag goes on the song, and the strip scrolls back there to show it.
 */
function Chips({ track }: { track: Track }) {
	const tags = useTagList();
	const keys = useTagKeys();
	const mac = useMacLabels();
	const toggle = useToggleTag();
	const [adding, setAdding] = useState(false);
	const touch = useTouch();
	const chips = stripChips(tags, track.tags, (tag) => touch || keys.has(tag.id));
	const strip = useRef<HTMLDivElement | null>(null);
	const moveChips = useListMotion();
	const stripRef = useCallback(
		(element: HTMLDivElement | null) => {
			strip.current = element;
			return moveChips(element);
		},
		[moveChips],
	);
	const shown = useRef(track);
	useLayoutEffect(() => {
		const before = shown.current;
		shown.current = track;
		if (before.id !== track.id || track.tags.some((name) => !hasTag(before, name))) {
			// At once: the chips slide from where they were on screen, which carries the scroll.
			strip.current?.scrollTo({ left: 0, behavior: "instant" });
		}
	}, [track]);
	return (
		<div
			ref={stripRef}
			className="flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto py-1 pointer-coarse:py-0.5 [scrollbar-width:none] max-sm:order-last max-sm:basis-full"
		>
			{chips.map(({ tag, on }) => {
				const chord = keys.get(tag.id);
				return (
					<TagChip
						key={tag.id}
						tag={tag}
						on={on}
						chord={chord === undefined ? null : chordLabel(chord, mac)}
						onToggle={() => toggle(tag.id, [track.id])}
					/>
				);
			})}
			{!touch && (
				<TagKeyCard
					open={adding}
					onOpenChange={setAdding}
					align="start"
					trigger={
						<PopoverTrigger
							render={<Button type="button" size="xs" variant="ghost" />}
							aria-label="Add tag key"
							{...tourTarget("tagging-key")}
						>
							<Keyboard /> {keys.size === 0 ? "Add tag key" : "Key"}
						</PopoverTrigger>
					}
				/>
			)}
		</div>
	);
}

/** The tags under one top-level tag, or the top-level tags with nothing under them. */
interface ChipGroup {
	/** The top-level tag's name; null for the tags that stand alone. */
	under: string | null;
	tags: Tag[];
}

/** `tags` in their own order, gathered under their top-level tags; the ones that stand alone last. */
function chipGroups(tags: readonly Tag[]): ChipGroup[] {
	const groups = new Map<string, ChipGroup>();
	const alone: Tag[] = [];
	for (const tag of tags) {
		const cut = tag.name.indexOf(TAG_SEP);
		if (cut === -1) {
			alone.push(tag);
			continue;
		}
		const under = tag.name.slice(0, cut);
		const group = groups.get(under.toLowerCase()) ?? { under, tags: [] };
		group.tags.push(tag);
		groups.set(under.toLowerCase(), group);
	}
	// A top-level tag with subtags is its group's name; one without is a chip.
	const lone = alone.filter((tag) => !groups.has(tag.name.toLowerCase()));
	return [...groups.values(), ...(lone.length > 0 ? [{ under: null, tags: lone }] : [])];
}

/**
 * The strip's chips under a finger: every tag, each where it always is, gathered under its
 * top-level tag on lines that wrap, so none is off the screen's side. More than fit scroll down.
 */
function WrappedChips({ track }: { track: Track }) {
	const tags = useTagList();
	const toggle = useToggleTag();
	return (
		<div className="order-last max-h-[38dvh] basis-full space-y-1.5 overflow-y-auto overscroll-contain pt-0.5 pb-2">
			{chipGroups(tags).map(({ under, tags: inGroup }) => (
				<section key={under ?? ""} aria-label={under ?? "Other tags"}>
					{under !== null && (
						<div className="pb-1 font-mono text-3xs text-muted-foreground uppercase tracking-[0.12em]">
							{under}
						</div>
					)}
					<div className="flex flex-wrap gap-1.5">
						{inGroup.map((tag) => (
							<TagChip
								key={tag.id}
								tag={tag}
								on={hasTag(track, tag.name)}
								chord={null}
								onToggle={() => toggle(tag.id, [track.id])}
							/>
						))}
					</div>
				</section>
			))}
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
	const phone = usePhoneLayout();
	const next = () => (progress.left === 0 ? stopTagging() : player.next());
	useShortcut("taggingNext", next);
	useShortcut("taggingPrev", player.prev);
	const nextHint = useShortcutHint("taggingNext", progress.left === 0 ? "Finish" : "Next song");
	const prevHint = useShortcutHint("taggingPrev", "Back a song");
	return (
		<div
			className="flex min-h-11 items-center gap-x-3 px-3 max-sm:border-b max-sm:border-hairline max-sm:flex-wrap max-sm:justify-between max-sm:gap-y-1 max-sm:pt-1"
			{...tourTarget("tagging-strip")}
		>
			<span className="flex shrink-0 items-center gap-2 text-sm">
				<Headphones className="size-4 text-primary" />
				<span className="font-medium">Tagging</span>
				<span className="text-muted-foreground text-xs tabular-nums">
					{progress.at} of {progress.total}
				</span>
			</span>
			{phone ? <WrappedChips track={track} /> : <Chips track={track} />}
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
 * (the ones it has first, lit), how far through the songs it is,
 * and Next and Back. Null when the session ends or something else is played.
 */
export function useTaggingStrip(): ReactNode | null {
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
