import { Eraser, Laptop, Music, Server, Tag, TriangleAlert } from "lucide-react";
import { createContext, type ReactNode, useContext, useMemo } from "react";
import { Change } from "#/components/change.tsx";
import { Song } from "#/components/song.tsx";
import { ItemRow, Settle } from "#/components/sync-review-item.tsx";
import { FieldDiffs, TagDiff } from "#/components/tag-diff.tsx";
import { Button } from "#/components/ui/button.tsx";
import { Fold, useFold } from "#/components/ui/fold.tsx";
import { ReviewContext, type ReviewControls, useReview } from "#/context/review-context.ts";
import type { SyncAction } from "#/lib/api.ts";
import { countOf, formatBytes } from "#/lib/format.ts";
import { LIST_GROUP, useListMotion } from "#/lib/list-motion.ts";
import { reducedMotion } from "#/lib/motion.ts";
import { OPS } from "#/lib/ops.ts";
import { TRASH } from "#/lib/platform.ts";
import { useTracks } from "#/lib/queries.ts";
import type { SongLike } from "#/lib/song-facts.ts";
import {
	filesIn,
	lineRuns,
	linesFor,
	type Outcome,
	type OutcomeLine,
	type OutcomeSection,
	type Phrase,
	PLACE_LOOK,
	type Place,
	phrasesFor,
	type Question,
	SECTIONS,
} from "#/lib/sync-outcome.ts";
import {
	albumFromPath,
	nameOf,
	type ReviewItem,
	relOf,
	trackIdOf,
} from "#/lib/sync-review-model.ts";
import { mergeDiffs } from "#/lib/tag-change.ts";
import { cn } from "#/lib/utils.ts";

/** One destination as the outcome review shows it. */
export interface OutcomeDestination {
	targetId: number;
	/** Its short name. */
	name: string;
	controls: ReviewControls;
	/** What went wrong reading it, above its list. */
	notice?: ReactNode;
	/** Files kept a while, files not compared and ignored files, under its list. */
	foot?: ReactNode;
}

const SECTION: Record<OutcomeSection, { title: string; icon: ReactNode }> = {
	songs: { title: "Songs", icon: <Music /> },
	tags: { title: "Tags in files", icon: <Tag /> },
	tidy: { title: "macOS ._ files", icon: <Eraser /> },
};

/** A part of the breakdown: full width, split from the next by a hairline. */
const FLAT = "border-hairline border-b last:border-b-0";
/** The heading of a part, kept in view at the top of the well while its lines scroll under it. */
const BAND =
	"sticky top-0 z-10 flex items-center gap-2.5 px-[var(--diff-inset)] py-2.5 [&>svg]:size-4";

/** Where on the page a place, or one section of it, starts. */
const anchorOf = (place: Place, targetId: number | null, section?: OutcomeSection) =>
	["sync-outcome", place, targetId ?? "all", section].filter((p) => p !== undefined).join("-");
const QUESTIONS_ANCHOR = "sync-outcome-questions";
const LEFT_ANCHOR = "sync-outcome-left";
const SKIPPED_ANCHOR = "sync-outcome-skipped";

/** Scrolls the breakdown to an anchor and moves focus there, so keys carry on from it. */
function jumpTo(anchor: string) {
	const el = document.getElementById(anchor);
	if (!el) {
		return;
	}
	el.scrollIntoView({ block: "start", behavior: reducedMotion() ? "auto" : "smooth" });
	el.focus({ preventScroll: true });
}

/**
 * A count in the summary that takes the reader to the changes it counts, in `look`: its place's
 * colour, or an op's.
 */
function Token({ look, anchor, children }: { look: string; anchor: string; children: ReactNode }) {
	return (
		<a
			href={`#${anchor}`}
			onClick={(e) => {
				e.preventDefault();
				jumpTo(anchor);
			}}
			className={cn(
				"whitespace-nowrap rounded-md px-1.5 py-0.5 font-medium outline-none hover:brightness-95 focus-visible:ring-2 focus-visible:ring-ring/60",
				look,
			)}
		>
			{children}
		</a>
	);
}

/** One place and what it gets, a token per kind of change. */
function PlaceSummary({
	place,
	name,
	note,
	targetId,
	lines,
}: {
	place: Place;
	name: string;
	note?: string | undefined;
	targetId: number | null;
	lines: readonly OutcomeLine[];
}) {
	const phrases = phrasesFor(lines, place);
	return (
		<div>
			<p className="font-semibold">
				<span className={PLACE_LOOK[place].text}>{name}</span>
				{note && <span className="font-normal text-muted-foreground"> {note}</span>}
			</p>
			{phrases.length > 0 ? (
				<div className="mt-1.5 flex flex-wrap gap-1.5">
					{phrases.map((p: Phrase) => (
						<Token
							key={`${p.section}-${p.text}`}
							look={p.removes ? OPS.remove.soft : PLACE_LOOK[place].soft}
							anchor={anchorOf(place, targetId, p.section)}
						>
							{p.text}
						</Token>
					))}
				</div>
			) : (
				<p className="text-muted-foreground">No changes</p>
			)}
		</div>
	);
}

/**
 * The review at a glance: what your library gets, what each destination gets, what needs the
 * user, and what stays as it is. Every count jumps to its changes.
 */
export function OutcomeSummary({
	outcome,
	destinations,
}: {
	outcome: Outcome;
	destinations: readonly OutcomeDestination[];
}) {
	const names = destinations.map((d) => d.name);
	const from = names.length === 1 ? names[0] : "your Remote Library";
	const questions = outcome.questions.length;
	const left = outcome.leftAlone.length;
	const skipped = outcome.skipped.length;
	return (
		<div className="space-y-4 text-sm">
			<PlaceSummary
				place="here"
				name="Your library"
				note={`from ${from}`}
				targetId={null}
				lines={outcome.lines}
			/>
			{destinations.map((d) => (
				<PlaceSummary
					key={d.targetId}
					place="there"
					name={d.name}
					targetId={d.targetId}
					lines={linesFor(outcome.lines, "there", { targetId: d.targetId })}
				/>
			))}
			{questions > 0 && (
				<div>
					<Token look={OPS.wait.soft} anchor={QUESTIONS_ANCHOR}>
						{countOf(questions, "song")} edited on both sides
					</Token>
					<p className="mt-1.5 text-muted-foreground">Choose which copy stays.</p>
				</div>
			)}
			{(left > 0 || skipped > 0) && (
				<div className="space-y-1.5 text-muted-foreground">
					{left > 0 && (
						<p>
							<Token look={OPS.skip.soft} anchor={LEFT_ANCHOR}>
								{countOf(left, "file")}
							</Token>{" "}
							only on {from} {left === 1 ? "stays" : "stay"} there.
						</p>
					)}
					{skipped > 0 && (
						<p>
							<Token look={OPS.skip.soft} anchor={SKIPPED_ANCHOR}>
								{countOf(skipped, "change")}
							</Token>{" "}
							skipped this time.
						</p>
					)}
				</div>
			)}
		</div>
	);
}

/** What the breakdown's rows read, given once by the breakdown. */
interface OutcomeView {
	destinationOf: (targetId: number) => OutcomeDestination | undefined;
	/** The song a file is: the library's, or one named from its file and folder. */
	songOf: (item: ReviewItem) => SongLike;
	/** The review holds several destinations, so a row not under one says which it is from. */
	multi: boolean;
}

const OutcomeContext = createContext<OutcomeView | null>(null);

function useOutcome(): OutcomeView {
	const view = useContext(OutcomeContext);
	if (view === null) {
		throw new Error("The outcome's parts go inside <OutcomeBreakdown>");
	}
	return view;
}

const DestinationContext = createContext<OutcomeDestination | null>(null);

function useDestination(): OutcomeDestination {
	const d = useContext(DestinationContext);
	if (d === null) {
		throw new Error("An outcome row goes inside <OfDestination>");
	}
	return d;
}

/** The destination a row is about, with its controls, for the row inside; nothing if it is gone. */
function OfDestination({ targetId, children }: { targetId: number; children: ReactNode }) {
	const d = useOutcome().destinationOf(targetId);
	if (d === undefined) {
		return null;
	}
	return (
		<DestinationContext value={d}>
			<ReviewContext value={d.controls}>{children}</ReviewContext>
		</DestinationContext>
	);
}

/** The place a block lists, and the destination it is when it is one destination's. */
const PlaceContext = createContext<{ place: Place; targetId: number | null } | null>(null);

function usePlace() {
	const place = useContext(PlaceContext);
	if (place === null) {
		throw new Error("A section goes inside <PlaceBlock>");
	}
	return place;
}

/** Whether a row says which destination it comes from: not under one destination's own block. */
function useShowsFrom(): boolean {
	const { multi } = useOutcome();
	const place = useContext(PlaceContext);
	return multi && (place?.targetId ?? null) === null;
}

/** A file's song from the library, or one named by its file and folder when the library lacks it. */
function useSongOf(): (item: ReviewItem) => SongLike {
	const tracks = useTracks().data;
	return useMemo(() => {
		const byId = new Map((tracks ?? []).map((t) => [t.id, t]));
		return (item: ReviewItem): SongLike => {
			const trackId = trackIdOf(item);
			const known = trackId === null ? undefined : byId.get(trackId);
			if (known?.title) {
				return known;
			}
			return {
				title: nameOf(item).replace(/\.[^.]+$/, ""),
				artist: albumFromPath(relOf(item)).artist,
				trackId,
			};
		};
	}, [tracks]);
}

/** What a change to a file does, in words, when no pills or path say it better. */
function actionText(a: SyncAction, lands: OutcomeLine["lands"]): string | null {
	switch (a.kind) {
		case "conflict":
			return lands === "there"
				? "Your copy replaces theirs, which is backed up first."
				: `Their copy replaces yours, which goes to the ${TRASH}.`;
		case "replace":
			return a.note
				? `Your newer file replaces theirs · ${a.note}`
				: "Your newer file replaces theirs.";
		case "update":
			return `Their newer file replaces yours, which goes to the ${TRASH}.`;
		default:
			return a.note;
	}
}

const DETAIL = "block text-muted-foreground text-xs";

/** What a change does, under its name, told from the place it lands in. */
function LineDetail({ line }: { line: OutcomeLine }) {
	const { choiceOf } = useReview();
	const destination = useDestination().name;
	if (line.source.type === "sidecars") {
		return <span className={DETAIL}>Left behind by macOS. Backed up first.</span>;
	}
	const item = line.source.item;
	if (item.side === "there") {
		const copied = line.kind === "added" ? `Copied from ${destination}` : "Backed up first";
		return <span className={DETAIL}>{[copied, item.file.note].filter(Boolean).join(" · ")}</span>;
	}
	const a = item.action;
	if (a.kind === "move" && a.from) {
		return (
			<span className={DETAIL}>
				<Change.Path was={a.from} now={a.rel} />
			</span>
		);
	}
	if (a.kind === "merge") {
		return <FieldDiffs diffs={mergeDiffs(a.merge ?? [], choiceOf(a))} />;
	}
	if (a.kind !== "conflict" && a.tags && a.tags.length > 0) {
		return <TagDiff changes={a.tags} />;
	}
	const text = actionText(a, line.lands);
	return text ? <span className={DETAIL}>{text}</span> : null;
}

/** The button that takes a change out (or back in), in words that fit what it is. */
function LineAction({ line, skipped }: { line: OutcomeLine; skipped: boolean }) {
	const controls = useReview();
	const button = (label: string, onClick: () => void) => (
		<Button variant="ghost" size="xs" className="shrink-0 text-muted-foreground" onClick={onClick}>
			{label}
		</Button>
	);
	if (line.source.type === "sidecars") {
		const { actions } = line.source;
		return button(skipped ? "Include" : "Skip", () => controls.toggleAll(actions, skipped));
	}
	const item = line.source.item;
	if (item.side === "there") {
		return button(line.kind === "added" ? "Don't copy" : "Don't delete", () =>
			controls.chooseThere([item.file], "leave"),
		);
	}
	const a = item.action;
	if (item.side === "bring" && a.kind === "conflict") {
		return button("Change", () => controls.forget(item.action));
	}
	return (
		<>
			{item.side === "bring" &&
			a.kind === "merge" &&
			Object.keys(controls.choiceOf(item.action)?.fields ?? {}).length > 0
				? button("Change", () => controls.forget(item.action))
				: null}
			{button(skipped ? "Include" : "Skip", () => controls.toggle(a))}
		</>
	);
}

/** How much a change copies: nothing for a move, a delete or `._` files. */
function bytesMoved(line: OutcomeLine): number {
	if (line.source.type === "sidecars" || line.kind === "deleted" || line.kind === "moved") {
		return 0;
	}
	const item = line.source.item;
	return item.side === "there" ? item.file.size : item.action.size;
}

/** Which destination a row comes from, when the list it is in holds several. */
function From() {
	const { name } = useDestination();
	return useShowsFrom() ? (
		<span className="mt-1 shrink-0 text-muted-foreground text-xs">from {name}</span>
	) : null;
}

/**
 * One change: the song (or a place's `._` files), what happens to it there, and the button that
 * takes it out. A change unticked is drawn struck, with the button that puts it back.
 */
function OutcomeRow({ line }: { line: OutcomeLine }) {
	const { picked } = useReview();
	const { songOf } = useOutcome();
	const skipped = !lineRuns(line, picked);
	const size = bytesMoved(line);
	const song: SongLike =
		line.source.type === "sidecars"
			? { title: countOf(filesIn(line), "macOS ._ file") }
			: songOf(line.source.item);
	return (
		<Song song={song}>
			<div className={cn("flex min-w-0 items-start gap-2.5 py-1.5", skipped && "opacity-50")}>
				{line.source.type === "sidecars" ? (
					<span className="mt-0.5 grid size-7 shrink-0 place-items-center rounded bg-muted text-muted-foreground [&_svg]:size-3.5">
						<Eraser />
					</span>
				) : (
					<Song.Cover size="sm" className="mt-0.5" />
				)}
				<div className="min-w-0 flex-1 text-sm">
					<Song.Inline
						className={cn(
							"font-medium",
							line.kind === "deleted" && "text-destructive",
							skipped && "line-through",
						)}
					/>
					{!skipped && <LineDetail line={line} />}
				</div>
				<From />
				{size > 0 && (
					<span className="mt-1 shrink-0 text-muted-foreground text-xs tabular-nums">
						{formatBytes(size)}
					</span>
				)}
				<LineAction line={line} skipped={skipped} />
			</div>
		</Song>
	);
}

/** How many changes of a long section show before "Show all". */
const FIRST_SHOWN = 40;

/** One kind of change landing in the block's place: its title, its count and its lines. */
function SectionBlock({
	section,
	lines,
}: {
	section: OutcomeSection;
	lines: readonly OutcomeLine[];
}) {
	const { place, targetId } = usePlace();
	const fold = useFold(lines, { first: FIRST_SHOWN });
	return (
		<section
			id={anchorOf(place, targetId, section)}
			tabIndex={-1}
			aria-label={SECTION[section].title}
			className="scroll-mt-14 border-hairline border-t px-[var(--diff-inset)] py-2 outline-none first:border-t-0"
		>
			<h4 className="flex items-center gap-2 py-1 font-semibold text-sm [&_svg]:size-3.5 [&_svg]:text-muted-foreground">
				{SECTION[section].icon}
				{SECTION[section].title}
				<span
					className={cn("ml-auto rounded-full px-2 text-xs tabular-nums", PLACE_LOOK[place].soft)}
				>
					{lines.reduce((n, l) => n + filesIn(l), 0).toLocaleString()}
				</span>
			</h4>
			<div {...LIST_GROUP} className="divide-y divide-hairline">
				{fold.items.map((line) => (
					<OfDestination key={line.key} targetId={line.targetId}>
						<OutcomeRow line={line} />
					</OfDestination>
				))}
			</div>
			<Fold.More fold={fold} word="all" />
		</section>
	);
}

/** The changes landing in the block's place, section by section. */
function PlaceLines({ lines }: { lines: readonly OutcomeLine[] }) {
	const { place } = usePlace();
	return (
		<div {...LIST_GROUP}>
			{SECTIONS.map((section) => {
				const mine = lines.filter((l) => linesFor([l], place, { section }).length > 0);
				return mine.length > 0 ? (
					<SectionBlock key={section} section={section} lines={mine} />
				) : null;
			})}
			{lines.length === 0 && (
				<p className="px-[var(--diff-inset)] py-3 text-muted-foreground text-sm">Stays as it is.</p>
			)}
		</div>
	);
}

/**
 * Everything that lands in one place, under a band in that place's colour: the library, or with
 * `targetId` one destination. `children` are its lines (`PlaceLines`) and anything around them.
 */
function PlaceBlock({
	place,
	targetId,
	title,
	from,
	children,
}: {
	place: Place;
	targetId: number | null;
	title: string;
	from: string;
	children: ReactNode;
}) {
	const look = PLACE_LOOK[place];
	return (
		<PlaceContext value={{ place, targetId }}>
			<section id={anchorOf(place, targetId)} className={FLAT}>
				<header className={cn(BAND, look.band)}>
					{place === "here" ? <Laptop className={look.text} /> : <Server className={look.text} />}
					<h3 className="min-w-0 flex-1 truncate font-semibold">{title}</h3>
					<span className="text-muted-foreground text-xs">{from}</span>
				</header>
				{children}
			</section>
		</PlaceContext>
	);
}

/** A block of files set apart from the places: files left alone, skipped changes. */
function Aside({
	anchor,
	title,
	children,
}: {
	anchor: string;
	title: ReactNode;
	children: ReactNode;
}) {
	return (
		<section
			id={anchor}
			tabIndex={-1}
			className={cn(FLAT, "bg-muted/40 px-[var(--diff-inset)] py-2 outline-none")}
		>
			<h3 className="flex items-center gap-2 py-1 font-semibold text-muted-foreground text-sm [&_svg]:size-4">
				{title}
			</h3>
			<div {...LIST_GROUP} className="divide-y divide-hairline [&>*]:py-2">
				{children}
			</div>
		</section>
	);
}

/** A song both sides edited: what each side did, and the choice that settles it. */
function QuestionRow({ question }: { question: Question }) {
	const a = question.action;
	const { name } = useDestination();
	return (
		<Song song={useOutcome().songOf({ side: "bring", action: a })}>
			<div className="flex min-w-0 items-start gap-2.5 px-[var(--diff-inset)] py-3">
				<Song.Cover size="sm" className="mt-0.5" />
				<div className="min-w-0 flex-1 space-y-2.5 text-sm">
					<div>
						<div className="flex min-w-0 items-baseline gap-1.5">
							<Song.Inline className="flex-1 font-medium" />
							<From />
							<span className="shrink-0 text-muted-foreground text-xs tabular-nums">
								{formatBytes(a.size)}
							</span>
						</div>
						<p className="text-muted-foreground text-xs">
							{a.kind === "merge"
								? "Both sides changed these tags. Pick a value for each."
								: `${a.note ?? "Both copies of the file changed since the last sync"}.`}
						</p>
					</div>
					<Settle action={a} theirs={name} />
				</div>
			</div>
		</Song>
	);
}

/**
 * Songs both sides edited, set apart above the places like one of them: nothing happens to them
 * until each is settled, which moves it into the place it lands in.
 */
function QuestionsBlock({ questions }: { questions: readonly Question[] }) {
	return (
		<section id={QUESTIONS_ANCHOR} tabIndex={-1} className={cn(FLAT, "outline-none")}>
			<header className={cn(BAND, OPS.wait.band)}>
				<TriangleAlert className={OPS.wait.text} />
				<h3 className="min-w-0 flex-1 truncate font-semibold">Edited on both sides</h3>
				<span className="text-muted-foreground text-xs">
					{countOf(questions.length, "song")} to settle
				</span>
			</header>
			<div {...LIST_GROUP} className="divide-y divide-hairline">
				{questions.map((q) => (
					<OfDestination key={q.key} targetId={q.targetId}>
						<QuestionRow question={q} />
					</OfDestination>
				))}
			</div>
		</section>
	);
}

/**
 * The review's breakdown: the questions, then what your library gets, then what each destination
 * gets, then the files that stay where they are and the changes skipped.
 */
export function OutcomeBreakdown({
	outcome,
	destinations,
}: {
	outcome: Outcome;
	destinations: readonly OutcomeDestination[];
}) {
	const moveLines = useListMotion();
	const songOf = useSongOf();
	const byId = new Map(destinations.map((d) => [d.targetId, d]));
	const multi = destinations.length > 1;
	const names = destinations.map((d) => d.name);
	const view: OutcomeView = { destinationOf: (id) => byId.get(id), songOf, multi };
	return (
		<OutcomeContext value={view}>
			<div ref={moveLines}>
				{outcome.questions.length > 0 && <QuestionsBlock questions={outcome.questions} />}
				<PlaceBlock
					place="here"
					targetId={null}
					title="Your library"
					from={`from ${multi ? "your Remote Library" : (names[0] ?? "")}`}
				>
					<PlaceLines lines={linesFor(outcome.lines, "here")} />
				</PlaceBlock>
				{destinations.map((d) => (
					<PlaceBlock
						key={d.targetId}
						place="there"
						targetId={d.targetId}
						title={d.name}
						from="from you"
					>
						{d.notice}
						<PlaceLines lines={linesFor(outcome.lines, "there", { targetId: d.targetId })} />
						{d.foot}
					</PlaceBlock>
				))}
				{outcome.leftAlone.length > 0 && (
					<Aside
						anchor={LEFT_ANCHOR}
						title={`Only on ${multi ? "your Remote Library" : names[0]}, left there`}
					>
						{outcome.leftAlone.map((f) => (
							<OfDestination key={f.key} targetId={f.targetId}>
								<ItemRow item={{ side: "there", file: f.file }} />
							</OfDestination>
						))}
					</Aside>
				)}
				{outcome.skipped.length > 0 && (
					<Aside anchor={SKIPPED_ANCHOR} title="Skipped this time">
						{outcome.skipped.map((line) => (
							<OfDestination key={line.key} targetId={line.targetId}>
								<OutcomeRow line={line} />
							</OfDestination>
						))}
					</Aside>
				)}
			</div>
		</OutcomeContext>
	);
}

/**
 * The review's frame: the summary and the run controls stay put on the left while the breakdown
 * scrolls on the right. In a narrow window the summary sits on top instead.
 */
export function OutcomeLayout({ aside, children }: { aside: ReactNode; children: ReactNode }) {
	return (
		<div className="grid grid-cols-1 @4xl:grid-cols-[20rem_minmax(0,1fr)]">
			<aside className="border-hairline border-b px-[var(--diff-inset)] py-4 @4xl:border-r @4xl:border-b-0">
				<div className="space-y-4 @4xl:sticky @4xl:top-4">{aside}</div>
			</aside>
			<div className="min-w-0">{children}</div>
		</div>
	);
}
