import { TriangleAlert } from "lucide-react";
import { createContext, type ReactNode, useContext, useMemo } from "react";
import { TickAll, TickBox } from "#/components/file-ops.tsx";
import { ReviewRow } from "#/components/sync-review-item.tsx";
import { Timeline } from "#/components/timeline.tsx";
import { Fold, useFold } from "#/components/ui/fold.tsx";
import { RouteName } from "#/components/when.tsx";
import { ReviewContext, type ReviewControls, useReview } from "#/context/review-context.ts";
import type { SyncAction } from "#/lib/api.ts";
import { countOf } from "#/lib/format.ts";
import { LIST_GROUP, useListMotion } from "#/lib/list-motion.ts";
import type { ChangeRow, Place as RoutePlace } from "#/lib/moments.ts";
import { reducedMotion } from "#/lib/motion.ts";
import { OPS, sumOps } from "#/lib/ops.ts";
import { useTracks } from "#/lib/queries.ts";
import type { SongLike } from "#/lib/song-facts.ts";
import type { ThereFile } from "#/lib/sync-choices.ts";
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
	SECTION_OF,
	SECTIONS,
} from "#/lib/sync-outcome.ts";
import {
	albumFromPath,
	nameOf,
	opOf,
	type ReviewDecisions,
	type ReviewItem,
	relOf,
	tickable,
	trackIdOf,
} from "#/lib/sync-review-model.ts";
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

const SECTION_NAME: Record<OutcomeSection, string> = {
	songs: "Songs",
	tags: "Tags in files",
	tidy: "macOS ._ files",
};

/** A part of the breakdown: full width, split from the next by a hairline. */
const FLAT = "border-hairline border-b last:border-b-0";
/** The heading of a part, kept in view at the top of the well while its lines scroll under it. */
const BAND =
	"sticky top-(--list-bar-room) z-10 flex min-h-10 items-center gap-2.5 px-[var(--diff-inset)] py-2 text-sm [&>svg]:size-4";

/** Where on the page a place, or one section of it, starts. */
const anchorOf = (place: Place, targetId: number | null, section?: OutcomeSection) =>
	["sync-outcome", place, targetId ?? "all", section].filter((p) => p !== undefined).join("-");
const QUESTIONS_ANCHOR = "sync-outcome-questions";
const LEFT_ANCHOR = "sync-outcome-left";
/** Where the first unticked change is listed. */
const skippedAnchor = (line: OutcomeLine) => {
	const place = line.lands === "there" ? "there" : "here";
	return anchorOf(place, place === "here" ? null : line.targetId, SECTION_OF[line.kind]);
};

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
	const [firstSkipped] = outcome.skipped;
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
				</div>
			)}
			{(left > 0 || firstSkipped !== undefined) && (
				<div className="space-y-1.5 text-muted-foreground">
					{left > 0 && (
						<p>
							<Token look={OPS.skip.soft} anchor={LEFT_ANCHOR}>
								{countOf(left, "file")}
							</Token>{" "}
							only on {from} {left === 1 ? "stays" : "stay"} there.
						</p>
					)}
					{firstSkipped !== undefined && (
						<p>
							<Token look={OPS.skip.soft} anchor={skippedAnchor(firstSkipped)}>
								{countOf(outcome.skipped.length, "change")}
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

/** Gives a row the controls of the destination it is about; nothing if that one is gone. */
function OfDestination({ targetId, children }: { targetId: number; children: ReactNode }) {
	const destination = useOutcome().destinationOf(targetId);
	return destination === undefined ? null : (
		<ReviewContext value={destination.controls}>{children}</ReviewContext>
	);
}

/** Which destination a row comes from, in a list that holds several. */
function From({ shown }: { shown: boolean }) {
	const { destination } = useReview();
	return shown ? <span>from {destination}</span> : null;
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

/** Every macOS `._` file of one place: ticked and unticked together. */
function SidecarsRow({ line, actions }: { line: OutcomeLine; actions: readonly SyncAction[] }) {
	const { picked, toggleAll } = useReview();
	const name = countOf(actions.length, "macOS ._ file");
	const on = lineRuns(line, picked);
	const row: ChangeRow = {
		key: line.key,
		op: "remove",
		subject: { kind: "item", itemKind: "files", name },
		details: [{ kind: "note", field: "File", text: "Backed up first" }],
	};
	return (
		<Timeline.Row
			row={row}
			tick={<TickBox label={name} on={on} onChange={() => toggleAll(actions, !on)} />}
			off={!on}
		/>
	);
}

/** A file of the review as the song it is, with the destination it is from where rows mix several. */
function SongRow({ item, from }: { item: ReviewItem; from: boolean }) {
	const { songOf } = useOutcome();
	return (
		<ReviewRow
			item={item}
			subject={{ kind: "song", song: songOf(item) }}
			aside={<From shown={from} />}
		/>
	);
}

/** How many changes of a long section show before "Show all". */
const FIRST_SHOWN = 40;

/** One kind of change landing in a place, with an anchor for the summary to jump to. */
function SectionLines({
	place,
	targetId,
	section,
	lines,
}: {
	place: Place;
	targetId: number | null;
	section: OutcomeSection;
	lines: readonly OutcomeLine[];
}) {
	const { multi } = useOutcome();
	const fold = useFold(lines, { first: FIRST_SHOWN });
	return (
		<section
			id={anchorOf(place, targetId, section)}
			tabIndex={-1}
			aria-label={SECTION_NAME[section]}
			className="scroll-mt-12 outline-none"
		>
			<Timeline.List className="pt-0">
				{fold.items.map((line) => (
					<OfDestination key={line.key} targetId={line.targetId}>
						{line.source.type === "sidecars" ? (
							<SidecarsRow line={line} actions={line.source.actions} />
						) : (
							<SongRow item={line.source.item} from={multi && targetId === null} />
						)}
					</OfDestination>
				))}
			</Timeline.List>
			<Fold.More fold={fold} word="all" />
		</section>
	);
}

/** A line's op, for the count beside its place's heading. */
const lineOp = (line: OutcomeLine, decide: ReviewDecisions) =>
	line.source.type === "sidecars" ? "remove" : opOf(line.source.item, decide);

/** The changes behind a line that a box over the whole list ticks. */
const lineActions = (line: OutcomeLine, decide: ReviewDecisions): readonly SyncAction[] =>
	line.source.type === "sidecars"
		? line.source.actions
		: tickable([line.source.item], decide.choiceOf);

/** The file a line is about when only the destination has it and the sync is to act on it. */
const actedOnThere = (line: OutcomeLine, decide: ReviewDecisions): readonly ThereFile[] =>
	line.source.type !== "sidecars" &&
	line.source.item.side === "there" &&
	decide.there(line.source.item.file) !== "leave"
		? [line.source.item.file]
		: [];

/**
 * Everything that lands in one place, under a band in that place's colour that says where it comes
 * from, how much of it runs, and ticks it all: the library, or with `targetId` one destination.
 */
function PlaceBlock({
	place,
	targetId,
	from,
	to,
	lines,
	notice,
	foot,
}: {
	place: Place;
	targetId: number | null;
	from: RoutePlace;
	to: RoutePlace;
	/** Its lines, ticked or not. */
	lines: readonly OutcomeLine[];
	notice?: ReactNode;
	foot?: ReactNode;
}) {
	const { destinationOf } = useOutcome();
	const known = lines.flatMap((line) => {
		const controls = destinationOf(line.targetId)?.controls;
		return controls === undefined ? [] : [{ line, controls }];
	});
	const running = known.filter(({ line, controls }) => lineRuns(line, controls.picked));
	const ticks = known.flatMap(({ line, controls }) =>
		lineActions(line, controls).map((action) => ({ action, controls })),
	);
	const there = known.flatMap(({ line, controls }) =>
		actedOnThere(line, controls).map((file) => ({ file, controls })),
	);
	const tickAll = (on: boolean) => {
		for (const { action, controls } of ticks) {
			controls.toggleAll([action], on);
		}
		// Unticked, nothing here may run. Ticking again never chooses to delete or copy these.
		if (!on) {
			for (const { file, controls } of there) {
				controls.chooseThere([file], "leave");
			}
		}
	};
	return (
		<section id={anchorOf(place, targetId)} className={FLAT}>
			<header className={cn(BAND, PLACE_LOOK[place].band)}>
				<h3 className="min-w-0">
					<RouteName route={{ kind: "between", from, to, direction: "out" }} />
				</h3>
				<Timeline.Counts
					counts={sumOps(
						running.map(({ line, controls }) => ({
							op: lineOp(line, controls),
							n: filesIn(line),
						})),
					)}
				/>
				<span className="ml-auto flex">
					<TickAll
						label={place === "here" ? "Select all to this device" : "Select all from this device"}
						on={
							ticks.filter(({ action, controls }) => controls.picked(action)).length + there.length
						}
						of={ticks.length + there.length}
						onAll={tickAll}
					/>
				</span>
			</header>
			{notice}
			<div {...LIST_GROUP} className="px-[var(--diff-inset)] py-1.5">
				{SECTIONS.map((section) => {
					const mine = linesFor(lines, place, { section });
					return mine.length > 0 ? (
						<SectionLines
							key={section}
							place={place}
							targetId={targetId}
							section={section}
							lines={mine}
						/>
					) : null;
				})}
				{lines.length === 0 && (
					<p className="py-1.5 text-muted-foreground text-sm">Stays as it is.</p>
				)}
			</div>
			{foot}
		</section>
	);
}

/** A block of rows set apart from the places: songs to settle, files left alone. */
function Aside({
	anchor,
	className,
	head,
	children,
}: {
	anchor: string;
	className?: string;
	head: ReactNode;
	children: ReactNode;
}) {
	return (
		<section id={anchor} tabIndex={-1} className={cn(FLAT, "outline-none", className)}>
			{head}
			<Timeline.List className="px-[var(--diff-inset)] py-1.5">{children}</Timeline.List>
		</section>
	);
}

/**
 * Songs both sides edited, set apart above the places: nothing happens to them until each is
 * settled, which moves it into the place it lands in.
 */
function QuestionsBlock({ questions }: { questions: readonly Question[] }) {
	const { multi } = useOutcome();
	return (
		<Aside
			anchor={QUESTIONS_ANCHOR}
			head={
				<header className={cn(BAND, OPS.wait.band)}>
					<TriangleAlert aria-hidden="true" className={OPS.wait.text} />
					<h3 className="min-w-0 font-medium">Edited on both sides</h3>
					<Timeline.Counts counts={[{ op: "wait", n: questions.length }]} />
				</header>
			}
		>
			{questions.map((question) => (
				<OfDestination key={question.key} targetId={question.targetId}>
					<SongRow item={{ side: "bring", action: question.action }} from={multi} />
				</OfDestination>
			))}
		</Aside>
	);
}

const HERE: RoutePlace = { kind: "here" };

/**
 * The review's breakdown: the questions, then what this library gets, then what each destination
 * gets, then the files that stay where they are. An unticked change stays in its place, quiet.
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
	const there: RoutePlace = { kind: "server", name: destinations.map((d) => d.name).join(", ") };
	const view: OutcomeView = { destinationOf: (id) => byId.get(id), songOf, multi };
	return (
		<OutcomeContext value={view}>
			<div ref={moveLines}>
				{outcome.questions.length > 0 && <QuestionsBlock questions={outcome.questions} />}
				<PlaceBlock
					place="here"
					targetId={null}
					from={there}
					to={HERE}
					lines={linesFor(outcome.planned, "here")}
				/>
				{destinations.map((d) => (
					<PlaceBlock
						key={d.targetId}
						place="there"
						targetId={d.targetId}
						from={HERE}
						to={{ kind: "server", name: d.name }}
						lines={linesFor(outcome.planned, "there", { targetId: d.targetId })}
						notice={d.notice}
						foot={d.foot}
					/>
				))}
				{outcome.leftAlone.length > 0 && (
					<Aside
						anchor={LEFT_ANCHOR}
						className="bg-muted/40"
						head={
							<h3 className="px-[var(--diff-inset)] pt-2.5 font-medium text-muted-foreground text-sm">
								Only on {there.name}, left there
							</h3>
						}
					>
						{outcome.leftAlone.map((left) => (
							<OfDestination key={left.key} targetId={left.targetId}>
								<SongRow item={{ side: "there", file: left.file }} from={multi} />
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
	const moveSummary = useListMotion();
	return (
		<div className="grid grid-cols-1 @4xl:grid-cols-[20rem_minmax(0,1fr)]">
			<aside className="border-hairline border-b px-[var(--diff-inset)] py-4 @4xl:border-r @4xl:border-b-0">
				<div
					ref={moveSummary}
					className="space-y-4 @4xl:sticky @4xl:top-[calc(var(--list-bar-room)+1rem)]"
				>
					{aside}
				</div>
			</aside>
			<div className="min-w-0">{children}</div>
		</div>
	);
}
