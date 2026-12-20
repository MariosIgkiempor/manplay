import { Link } from "@tanstack/react-router";
import { Eraser, Laptop, Music, Server, Tag, TriangleAlert } from "lucide-react";
import * as React from "react";
import { type ReactNode, useMemo, useState } from "react";
import { AlbumArt } from "#/components/album-art.tsx";
import { ConflictChoice, MergeTable } from "#/components/sync-incoming.tsx";
import { ItemRow, MoveLine, type ReviewControls } from "#/components/sync-review-item.tsx";
import { FieldDiffs, TagDiff } from "#/components/tag-diff.tsx";
import { Button } from "#/components/ui/button.tsx";
import type { SyncAction } from "#/lib/api.ts";
import { formatBytes } from "#/lib/format.ts";
import { LIST_GROUP, useListMotion } from "#/lib/list-motion.ts";
import { reducedMotion } from "#/lib/motion.ts";
import { listNames } from "#/lib/names.ts";
import { TRASH } from "#/lib/platform.ts";
import { useTracks } from "#/lib/queries.ts";
import {
	filesIn,
	linesFor,
	type Outcome,
	type OutcomeLine,
	type OutcomeSection,
	type Phrase,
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
	/** It shares a library: tags, playlists and analysis go with it on their own. */
	sharesLibrary: boolean;
	controls: ReviewControls;
	/** What went wrong reading it, above its list. */
	notice?: ReactNode;
	/** Files kept a while, files not compared and ignored files, under its list. */
	foot?: ReactNode;
}

/** The colours of the two places, the same everywhere: green lands here, blue lands there. */
const PLACE_TONE: Record<Place, { text: string; soft: string; band: string }> = {
	here: {
		text: "text-success",
		soft: "bg-success/15 text-success",
		band: "bg-[color-mix(in_oklab,var(--success)_12%,var(--well))]",
	},
	there: {
		text: "text-primary",
		soft: "bg-primary/15 text-primary",
		band: "bg-[color-mix(in_oklab,var(--primary)_12%,var(--well))]",
	},
};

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

const WARN_BAND = "bg-[color-mix(in_oklab,var(--warning)_12%,var(--well))]";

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

const count = (n: number) => n.toLocaleString();
const plural = (n: number, one: string, many = `${one}s`) => `${count(n)} ${n === 1 ? one : many}`;

/** "a, b and c" from parts that are already elements. */
function joined(parts: readonly ReactNode[]): ReactNode {
	return parts.map((p, i) => (
		// biome-ignore lint/suspicious/noArrayIndexKey: the parts are a sentence; their order is their identity
		<React.Fragment key={i}>
			{i > 0 && (i === parts.length - 1 ? " and " : ", ")}
			{p}
		</React.Fragment>
	));
}

type TokenTone = Place | "warn" | "remove" | "plain";

const TOKEN_TONE: Record<TokenTone, string> = {
	here: PLACE_TONE.here.soft,
	there: PLACE_TONE.there.soft,
	warn: "bg-warning/15 text-warning",
	remove: "bg-destructive/15 text-destructive",
	plain: "bg-muted text-muted-foreground",
};

/** A count in the summary that takes the reader to the changes it counts. */
function Token({
	tone,
	anchor,
	children,
}: {
	tone: TokenTone;
	anchor: string;
	children: ReactNode;
}) {
	return (
		<a
			href={`#${anchor}`}
			onClick={(e) => {
				e.preventDefault();
				jumpTo(anchor);
			}}
			className={cn(
				"whitespace-nowrap rounded-md px-1.5 py-0.5 font-medium outline-none hover:brightness-95 focus-visible:ring-2 focus-visible:ring-ring/60",
				TOKEN_TONE[tone],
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
				<span className={PLACE_TONE[place].text}>{name}</span>
				{note && <span className="font-normal text-muted-foreground"> {note}</span>}
			</p>
			{phrases.length > 0 ? (
				<div className="mt-1.5 flex flex-wrap gap-1.5">
					{phrases.map((p: Phrase) => (
						<Token
							key={`${p.section}-${p.text}`}
							tone={p.removes ? "remove" : place}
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
	const sharing = destinations.filter((d) => d.sharesLibrary).map((d) => d.name);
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
					<Token tone="warn" anchor={QUESTIONS_ANCHOR}>
						{plural(questions, "song")} edited on both sides
					</Token>
					<p className="mt-1.5 text-muted-foreground">Choose which copy stays.</p>
				</div>
			)}
			{(left > 0 || skipped > 0) && (
				<div className="space-y-1.5 text-muted-foreground">
					{left > 0 && (
						<p>
							<Token tone="plain" anchor={LEFT_ANCHOR}>
								{plural(left, "file")}
							</Token>{" "}
							only on {from} {left === 1 ? "stays" : "stay"} there.
						</p>
					)}
					{skipped > 0 && (
						<p>
							<Token tone="plain" anchor={SKIPPED_ANCHOR}>
								{plural(skipped, "change")}
							</Token>{" "}
							skipped this time.
						</p>
					)}
				</div>
			)}
			{sharing.length > 0 && (
				<p className="text-muted-foreground text-xs leading-5">
					Songs, playlists, tags and analysis sync with {joined(sharing)} on their own. See{" "}
					<Link to="/changes" className="underline underline-offset-2 hover:text-foreground">
						Changes
					</Link>
					.
				</p>
			)}
		</div>
	);
}

/** Names the song a change is about. */
type SongName = (line: OutcomeLine) => { title: string; artist: string };

type ItemName = (item: ReviewItem) => { title: string; artist: string };

/** A file's song title and artist from the library, or its file name and folder when the library lacks it. */
function useItemNames(): ItemName {
	const tracks = useTracks().data;
	return useMemo(() => {
		const byId = new Map(
			(tracks ?? []).map((t) => [t.id, { title: t.title, artist: listNames(t.artist) }]),
		);
		return (item: ReviewItem) => {
			const id = trackIdOf(item);
			const known = id === null ? undefined : byId.get(id);
			if (known?.title) {
				return known;
			}
			return {
				title: nameOf(item).replace(/\.[^.]+$/, ""),
				artist: albumFromPath(relOf(item)).artist,
			};
		};
	}, [tracks]);
}

/** A song's title and artist from the library, or its file name and folder when the library lacks it. */
function useSongNames(): SongName {
	const itemName = useItemNames();
	return useMemo(
		() =>
			(line: OutcomeLine): { title: string; artist: string } =>
				line.source.type === "sidecars"
					? { title: plural(filesIn(line), "macOS ._ file"), artist: "" }
					: itemName(line.source.item),
		[itemName],
	);
}

/** What a change to a file does, in words, when no pills or path say it better. */
function actionText(a: SyncAction, place: Place): string | null {
	switch (a.kind) {
		case "conflict":
			return place === "there"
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
function LineDetail({
	line,
	place,
	controls,
	destination,
}: {
	line: OutcomeLine;
	place: Place;
	controls: ReviewControls;
	destination: string;
}) {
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
				<MoveLine from={a.from} to={a.rel} />
			</span>
		);
	}
	if (a.kind === "merge") {
		return <FieldDiffs diffs={mergeDiffs(a.merge ?? [], controls.choiceOf(a))} />;
	}
	if (a.kind !== "conflict" && a.tags && a.tags.length > 0) {
		return <TagDiff changes={a.tags} />;
	}
	const text = actionText(a, place);
	return text ? <span className={DETAIL}>{text}</span> : null;
}

/** The button that takes a change out (or back in), in words that fit what it is. */
function LineAction({
	line,
	controls,
	skipped,
}: {
	line: OutcomeLine;
	controls: ReviewControls;
	skipped: boolean;
}) {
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

/** A song's cover, or an icon for a file the library has no cover for. */
function SongCover({ trackId, icon = <Music /> }: { trackId: number | null; icon?: ReactNode }) {
	if (trackId !== null) {
		return <AlbumArt trackId={trackId} className="mt-0.5 size-7 shrink-0 rounded" />;
	}
	return (
		<span className="mt-0.5 grid size-7 shrink-0 place-items-center rounded bg-muted text-muted-foreground [&_svg]:size-3.5">
			{icon}
		</span>
	);
}

/** The song's cover, or an icon for files the library has no cover for. */
function LineLead({ line }: { line: OutcomeLine }) {
	const id = line.source.type === "item" ? trackIdOf(line.source.item) : null;
	return <SongCover trackId={id} icon={line.kind === "tidied" ? <Eraser /> : <Music />} />;
}

/** One change: the song, what happens to it there, and the button that takes it out. */
function OutcomeRow({
	line,
	place,
	destination,
	songName,
	showFrom,
	skipped = false,
}: {
	line: OutcomeLine;
	place: Place;
	destination: OutcomeDestination;
	songName: SongName;
	/** Say which destination it comes from: the review holds several. */
	showFrom: boolean;
	skipped?: boolean;
}) {
	const names = songName(line);
	const size = bytesMoved(line);
	return (
		<div className={cn("flex min-w-0 items-start gap-2.5 py-1.5", skipped && "opacity-50")}>
			<LineLead line={line} />
			<div className="min-w-0 flex-1 text-sm">
				<div className="flex min-w-0 items-baseline gap-1.5">
					<span
						className={cn(
							"min-w-0 truncate font-medium",
							line.kind === "deleted" && "text-destructive",
							skipped && "line-through",
						)}
					>
						{names.title}
					</span>
					{names.artist && (
						<span className="min-w-0 truncate text-muted-foreground text-xs">{names.artist}</span>
					)}
				</div>
				{!skipped && (
					<LineDetail
						line={line}
						place={place}
						controls={destination.controls}
						destination={destination.name}
					/>
				)}
			</div>
			{showFrom && (
				<span className="mt-1 shrink-0 text-muted-foreground text-xs">from {destination.name}</span>
			)}
			{size > 0 && (
				<span className="mt-1 shrink-0 text-muted-foreground text-xs tabular-nums">
					{formatBytes(size)}
				</span>
			)}
			<LineAction line={line} controls={destination.controls} skipped={skipped} />
		</div>
	);
}

/** How many changes of a long section show before "Show all". */
const FIRST_SHOWN = 40;

/** One kind of change landing in a place: its title, its count and its lines. */
function SectionBlock({
	place,
	section,
	lines,
	targetId,
	destinationOf,
	songName,
	showFrom,
}: {
	place: Place;
	section: OutcomeSection;
	lines: readonly OutcomeLine[];
	targetId: number | null;
	destinationOf: (targetId: number) => OutcomeDestination | undefined;
	songName: SongName;
	showFrom: boolean;
}) {
	const [all, setAll] = useState(false);
	const shown = all ? lines : lines.slice(0, FIRST_SHOWN);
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
					className={cn("ml-auto rounded-full px-2 text-xs tabular-nums", PLACE_TONE[place].soft)}
				>
					{count(lines.reduce((n, l) => n + filesIn(l), 0))}
				</span>
			</h4>
			<div {...LIST_GROUP} className="divide-y divide-hairline">
				{shown.map((line) => {
					const d = destinationOf(line.targetId);
					return d ? (
						<OutcomeRow
							key={line.key}
							line={line}
							place={place}
							destination={d}
							songName={songName}
							showFrom={showFrom}
						/>
					) : null;
				})}
			</div>
			{lines.length > shown.length && (
				<Button
					variant="ghost"
					size="xs"
					className="text-muted-foreground"
					onClick={() => setAll(true)}
				>
					Show all {count(lines.length)}
				</Button>
			)}
		</section>
	);
}

/** Everything that lands in one place, section by section, under a band in that place's colour. */
function PlaceBlock({
	place,
	title,
	from,
	lines,
	targetId,
	destinationOf,
	songName,
	showFrom,
	notice,
	foot,
}: {
	place: Place;
	title: string;
	from: string;
	lines: readonly OutcomeLine[];
	targetId: number | null;
	destinationOf: (targetId: number) => OutcomeDestination | undefined;
	songName: SongName;
	showFrom: boolean;
	notice?: ReactNode;
	foot?: ReactNode;
}) {
	return (
		<section id={anchorOf(place, targetId)} className={FLAT}>
			<header className={cn(BAND, PLACE_TONE[place].band)}>
				{place === "here" ? (
					<Laptop className={PLACE_TONE.here.text} />
				) : (
					<Server className={PLACE_TONE.there.text} />
				)}
				<h3 className="min-w-0 flex-1 truncate font-semibold">{title}</h3>
				<span className="text-muted-foreground text-xs">{from}</span>
			</header>
			{notice}
			<div {...LIST_GROUP}>
				{SECTIONS.map((section) => {
					const mine = lines.filter((l) => linesFor([l], place, { section }).length > 0);
					return mine.length > 0 ? (
						<SectionBlock
							key={section}
							place={place}
							section={section}
							lines={mine}
							targetId={targetId}
							destinationOf={destinationOf}
							songName={songName}
							showFrom={showFrom}
						/>
					) : null;
				})}
				{lines.length === 0 && (
					<p className="px-[var(--diff-inset)] py-3 text-muted-foreground text-sm">
						Stays as it is.
					</p>
				)}
			</div>
			{foot}
		</section>
	);
}

/** A block of files set apart from the places: questions, files left alone, skipped changes. */
function Aside({
	anchor,
	title,
	tone,
	children,
}: {
	anchor: string;
	title: ReactNode;
	tone: "warn" | "plain";
	children: ReactNode;
}) {
	return (
		<section
			id={anchor}
			tabIndex={-1}
			className={cn(
				FLAT,
				"px-[var(--diff-inset)] py-2 outline-none",
				tone === "warn" ? "bg-warning/5" : "bg-muted/40",
			)}
		>
			<h3
				className={cn(
					"flex items-center gap-2 py-1 font-semibold text-sm [&_svg]:size-4",
					tone === "warn" ? "text-warning" : "text-muted-foreground",
				)}
			>
				{title}
			</h3>
			<div {...LIST_GROUP} className="divide-y divide-hairline [&>*]:py-2">
				{children}
			</div>
		</section>
	);
}

/** A song both sides edited: what each side did, and the choice that settles it. */
function QuestionRow({
	question,
	destination,
	itemName,
	showFrom,
}: {
	question: Question;
	destination: OutcomeDestination;
	itemName: ItemName;
	showFrom: boolean;
}) {
	const a = question.action;
	const { controls } = destination;
	const item: ReviewItem = { side: "bring", action: a };
	const names = itemName(item);
	const choice = controls.choiceOf(a);
	const fields = a.merge ?? [];
	const settled = mergeDiffs(fields, choice);
	const open = fields.filter((f) => f.side === null);
	return (
		<div className="flex min-w-0 items-start gap-2.5 px-[var(--diff-inset)] py-3">
			<SongCover trackId={trackIdOf(item)} />
			<div className="min-w-0 flex-1 space-y-2.5 text-sm">
				<div>
					<div className="flex min-w-0 items-baseline gap-1.5">
						<span className="min-w-0 truncate font-medium">{names.title}</span>
						{names.artist && (
							<span className="min-w-0 truncate text-muted-foreground text-xs">{names.artist}</span>
						)}
						<span className="flex-1" />
						{showFrom && (
							<span className="shrink-0 text-muted-foreground text-xs">
								from {destination.name}
							</span>
						)}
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
				{settled.length > 0 && <FieldDiffs diffs={settled} />}
				{a.kind === "merge" ? (
					<MergeTable
						fields={open}
						choice={choice}
						theirs={destination.name}
						onChoose={(next) => controls.resolve(a, next)}
					/>
				) : (
					<ConflictChoice
						action={a}
						choice={choice}
						theirs={destination.name}
						onChoose={(next) => controls.resolve(a, next)}
					/>
				)}
			</div>
		</div>
	);
}

/**
 * Songs both sides edited, set apart above the places like one of them: nothing happens to them
 * until each is settled, which moves it into the place it lands in.
 */
function QuestionsBlock({
	questions,
	destinationOf,
	showFrom,
}: {
	questions: readonly Question[];
	destinationOf: (targetId: number) => OutcomeDestination | undefined;
	showFrom: boolean;
}) {
	const itemName = useItemNames();
	return (
		<section id={QUESTIONS_ANCHOR} tabIndex={-1} className={cn(FLAT, "outline-none")}>
			<header className={cn(BAND, WARN_BAND)}>
				<TriangleAlert className="text-warning" />
				<h3 className="min-w-0 flex-1 truncate font-semibold">Edited on both sides</h3>
				<span className="text-muted-foreground text-xs">
					{questions.length === 1 ? "1 song to settle" : `${questions.length} songs to settle`}
				</span>
			</header>
			<div {...LIST_GROUP} className="divide-y divide-hairline">
				{questions.map((q) => {
					const d = destinationOf(q.targetId);
					return d ? (
						<QuestionRow
							key={q.key}
							question={q}
							destination={d}
							itemName={itemName}
							showFrom={showFrom}
						/>
					) : null;
				})}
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
	const songName = useSongNames();
	const byId = new Map(destinations.map((d) => [d.targetId, d]));
	const destinationOf = (id: number) => byId.get(id);
	const multi = destinations.length > 1;
	const names = destinations.map((d) => d.name);
	return (
		<div ref={moveLines}>
			{outcome.questions.length > 0 && (
				<QuestionsBlock
					questions={outcome.questions}
					destinationOf={destinationOf}
					showFrom={multi}
				/>
			)}
			<PlaceBlock
				place="here"
				title="Your library"
				from={`from ${multi ? "your Remote Library" : (names[0] ?? "")}`}
				lines={linesFor(outcome.lines, "here")}
				targetId={null}
				destinationOf={destinationOf}
				songName={songName}
				showFrom={multi}
			/>
			{destinations.map((d) => (
				<PlaceBlock
					key={d.targetId}
					place="there"
					title={d.name}
					from="from you"
					lines={linesFor(outcome.lines, "there", { targetId: d.targetId })}
					targetId={d.targetId}
					destinationOf={destinationOf}
					songName={songName}
					showFrom={false}
					notice={d.notice}
					foot={d.foot}
				/>
			))}
			{outcome.leftAlone.length > 0 && (
				<Aside
					anchor={LEFT_ANCHOR}
					tone="plain"
					title={`Only on ${multi ? "your Remote Library" : names[0]}, left there`}
				>
					{outcome.leftAlone.map((f) => {
						const d = byId.get(f.targetId);
						return d ? (
							<ItemRow key={f.key} item={{ side: "there", file: f.file }} controls={d.controls} />
						) : null;
					})}
				</Aside>
			)}
			{outcome.skipped.length > 0 && (
				<Aside anchor={SKIPPED_ANCHOR} tone="plain" title="Skipped this time">
					{outcome.skipped.map((line) => {
						const d = byId.get(line.targetId);
						return d ? (
							<OutcomeRow
								key={line.key}
								line={line}
								place={line.lands === "here" ? "here" : "there"}
								destination={d}
								songName={songName}
								showFrom={multi}
								skipped
							/>
						) : null;
					})}
				</Aside>
			)}
		</div>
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
