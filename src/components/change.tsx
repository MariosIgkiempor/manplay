import { ArrowRight } from "lucide-react";
import type { ReactNode } from "react";
import { AlbumArt } from "#/components/album-art.tsx";
import { CueColor, CueMark, cueLabel } from "#/components/cue-mark.tsx";
import { TagName } from "#/components/tag-icon.tsx";
import { useFold } from "#/components/ui/fold.tsx";
import { KeyChip } from "#/components/vinyl/key-chip.tsx";
import { useDetailNav } from "#/context/detail-context.ts";
import { type Cue, stamp } from "#/lib/cues.ts";
import type { Detail, HeldCount, SetBy } from "#/lib/moments.ts";
import { OPS, type Op } from "#/lib/ops.ts";
import { type SongLike, songFacts } from "#/lib/song-facts.ts";
import { trimmed } from "#/lib/text-diff.ts";
import { cn } from "#/lib/utils.ts";
import {
	type CuePart,
	cueParts,
	type FolderPath,
	type ListPart,
	markedDifference,
	nameParts,
	type PlaylistName,
	playlistParts,
	type TagPath,
	tagParts,
	type ValueChange,
} from "#/lib/value-change.ts";
import { FIGURE } from "#/lib/vinyl.ts";

/** An op's sign in its colour, in a column of its own before a line. */
export function OpMark({ op, className }: { op: Op; className?: string }) {
	return (
		<span
			aria-hidden="true"
			className={cn("w-3.5 shrink-0 text-center font-semibold", OPS[op].text, className)}
		>
			{OPS[op].sign}
		</span>
	);
}

/** What was there, struck. */
function Was({ children }: { children: ReactNode }) {
	return (
		<del className="min-w-0 break-words text-muted-foreground decoration-muted-foreground/50">
			{children}
		</del>
	);
}

/** What was there, struck, an arrow, and what is there now. */
function Pair({ was, now }: { was: ReactNode; now: ReactNode }) {
	return (
		<span className="inline-flex min-w-0 max-w-full flex-wrap items-center gap-x-1.5">
			<Was>{was}</Was>
			<ArrowRight aria-label="became" className="size-3 shrink-0 text-muted-foreground" />
			<ins className="min-w-0 break-words font-medium no-underline">{now}</ins>
		</span>
	);
}

const PILL =
	"inline-flex min-w-0 max-w-full items-center gap-1 rounded-md px-1.5 text-xs leading-5";

/** A value put in where there was none. */
function PutIn({ children }: { children: ReactNode }) {
	return (
		<ins className={cn(PILL, OPS.add.soft, "font-medium no-underline")}>
			<span aria-hidden="true">{OPS.add.sign}</span>
			<span className="sr-only">Added </span>
			<span className="min-w-0 break-words">{children}</span>
		</ins>
	);
}

/** A value taken out with nothing in its place. */
function TakenOut({ children }: { children: ReactNode }) {
	return (
		<span className={cn(PILL, OPS.remove.soft, "font-medium")}>
			<span aria-hidden="true">{OPS.remove.sign}</span>
			<span className="sr-only">Removed </span>
			<del className="min-w-0 break-words decoration-destructive/50">{children}</del>
		</span>
	);
}

/** A value of a list that stayed. */
function Kept({ children }: { children: ReactNode }) {
	return (
		<span className={cn(PILL, "bg-muted text-muted-foreground")}>
			<span className="min-w-0 break-words">{children}</span>
		</span>
	);
}

/** Two sides of one value, either of them empty: put in, taken out, or changed. */
function Sides({ was, now }: { was: ReactNode | null; now: ReactNode | null }) {
	if (was === null) {
		return now !== null && <PutIn>{now}</PutIn>;
	}
	return now === null ? <TakenOut>{was}</TakenOut> : <Pair was={was} now={now} />;
}

/** A long text that mostly stayed, once, with only the difference marked. */
function MarkedText({ was, now }: { was: string; now: string }) {
	const diff = markedDifference(was, now);
	if (diff === null) {
		return <Pair was={was} now={now} />;
	}
	const [removedLead, removed, removedTrail] = trimmed(diff.removed);
	const [addedLead, added, addedTrail] = trimmed(diff.added);
	return (
		<span className="min-w-0 break-words" data-hint={`${was} → ${now}`}>
			{diff.before}
			{removed !== "" && (
				<>
					{removedLead}
					<del className="text-destructive decoration-destructive/50">{removed}</del>
					{removedTrail}
				</>
			)}
			{removed !== "" && added !== "" && " "}
			{added !== "" && (
				<>
					{addedLead}
					<ins className="font-medium text-success no-underline">{added}</ins>
					{addedTrail}
				</>
			)}
			{diff.after}
		</span>
	);
}

/** One value of a list, by what became of it. */
function ListValue({
	kind,
	children,
}: {
	kind: Exclude<ListPart<string>["kind"], "swapped">;
	children: ReactNode;
}) {
	const Value = { added: PutIn, removed: TakenOut, kept: Kept }[kind];
	return <Value>{children}</Value>;
}

/** The values of a list that changed, each as what became of it. */
function ListValues<Value extends string | null>({
	parts,
	children,
}: {
	parts: readonly ListPart<Value>[];
	children: (value: Value) => ReactNode;
}) {
	return (
		<span className="flex min-w-0 flex-wrap items-center gap-1">
			{parts.map((part) =>
				part.kind === "swapped" ? (
					<Pair key={`swapped/${part.to}`} was={children(part.from)} now={children(part.to)} />
				) : (
					<ListValue key={`${part.kind}/${part.value}`} kind={part.kind}>
						{children(part.value)}
					</ListValue>
				),
			)}
		</span>
	);
}

const tagName = (tag: TagPath) =>
	tag === null ? "a deleted tag" : <TagName name={tag} section="history" />;

const playlistName = (playlist: PlaylistName) => playlist ?? "a deleted playlist";

/** Only what changed about a cue: its colour, its time, its name. */
function CueNow({ was, now }: { was: Cue; now: Cue }) {
	return (
		<span className="inline-flex min-w-0 items-center gap-1">
			{was.color !== now.color && <CueColor cue={now} />}
			{was.start !== now.start && <span className={FIGURE}>{stamp(now.start)}</span>}
			{was.name !== now.name && <span className="truncate">{now.name || "no name"}</span>}
		</span>
	);
}

function CueChange({ part }: { part: CuePart }) {
	if (part.kind === "added") {
		return (
			<PutIn>
				<CueMark cue={part.cue} />
			</PutIn>
		);
	}
	if (part.kind === "removed") {
		return (
			<TakenOut>
				<CueMark cue={part.cue} />
			</TakenOut>
		);
	}
	return (
		<span className="inline-flex min-w-0 max-w-full flex-wrap items-center gap-x-1.5">
			<CueMark cue={part.was} className="text-foreground" />
			<ArrowRight aria-label="became" className="size-3 shrink-0 text-muted-foreground" />
			<CueNow was={part.was} now={part.now} />
		</span>
	);
}

const cueKey = (part: CuePart) => {
	const cue = part.kind === "changed" ? part.now : part.cue;
	return `${part.kind}/${cueLabel(cue)}/${cue.start}`;
};

const pathText = (path: FolderPath) => path.join(" / ") || "(top level)";

/** A cover: only the picture there is now can be shown. */
function CoverChange({ now, trackId }: Extract<ValueChange, { type: "cover" }>) {
	if (now === "none") {
		return <TakenOut>Cover</TakenOut>;
	}
	return (
		<span className="inline-flex items-center gap-2 font-medium">
			{trackId !== null && <AlbumArt trackId={trackId} className="size-7 rounded" />}
			New cover
		</span>
	);
}

/** A value that changed, drawn as that kind of value is drawn everywhere: old, then new. */
function ValueSides({ change }: { change: ValueChange }) {
	switch (change.type) {
		case "text":
			return change.was !== null && change.now !== null ? (
				<MarkedText was={change.was} now={change.now} />
			) : (
				<Sides was={change.was} now={change.now} />
			);
		case "fileName":
			return <Sides was={change.was} now={change.now} />;
		case "figure": {
			const figure = (text: string | null) =>
				text === null ? null : <span className={FIGURE}>{text}</span>;
			return <Sides was={figure(change.was)} now={figure(change.now)} />;
		}
		case "key": {
			const chip = (key: string | null) =>
				key === null ? null : <KeyChip musicalKey={key} className="[text-decoration:inherit]" />;
			return <Sides was={chip(change.was)} now={chip(change.now)} />;
		}
		case "names":
			return <ListValues parts={nameParts(change.was, change.now)}>{(name) => name}</ListValues>;
		case "tags":
			return <ListValues parts={tagParts(change.was, change.now)}>{tagName}</ListValues>;
		case "playlists":
			return <ListValues parts={playlistParts(change.was, change.now)}>{playlistName}</ListValues>;
		case "cues":
			return (
				<span className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1">
					{cueParts(change.was, change.now).map((part) => (
						<CueChange key={cueKey(part)} part={part} />
					))}
				</span>
			);
		case "folder":
			return (
				<Sides was={change.was && pathText(change.was)} now={change.now && pathText(change.now)} />
			);
		case "cover":
			return <CoverChange {...change} />;
	}
}

const SET_BY: Record<SetBy, string> = { hand: "by hand", analysis: "as analyzed" };

/**
 * What a value was and what it is now: a pill where it was put in or taken out, else old struck,
 * an arrow, new. `setBy` says how a figure came to be, after it.
 */
function ChangeValue({ change, setBy }: { change: ValueChange; setBy?: SetBy | undefined }) {
	return (
		<>
			<ValueSides change={change} />
			{setBy !== undefined && (
				<span className="ml-2 text-muted-foreground text-xs">{SET_BY[setBy]}</span>
			)}
		</>
	);
}

/**
 * A song named in a line, opening its card while the library still has it. A button cannot be
 * broken over lines like words, so the comma after it is its own.
 */
function SongLink({ song, after }: { song: SongLike; after: string }) {
	const go = useDetailNav();
	const { title, trackId } = songFacts(song);
	if (trackId === null) {
		return `${title}${after}`;
	}
	return (
		<button
			type="button"
			className="text-left hover:text-foreground hover:underline"
			onClick={() => go({ kind: "song", trackId })}
		>
			{title}
			{after}
		</button>
	);
}

/** Songs a line names before "N more". */
const SONGS_NAMED = 3;

/** How many songs one op was done to, then which: the first few by name, the rest on request. */
function Held({ count }: { count: HeldCount }) {
	const fold = useFold(count.songs, { first: SONGS_NAMED });
	return (
		<span className="flex min-w-0 items-start gap-1.5">
			<ChangeCount op={count.op} n={count.n}>
				{count.after}
			</ChangeCount>
			{fold.items.length > 0 && (
				<span data-in-words className="min-w-0 text-muted-foreground">
					{fold.items.map((song, i) => (
						// biome-ignore lint/suspicious/noArrayIndexKey: a fixed list whose songs can repeat
						<span key={i}>
							{i > 0 && " "}
							<SongLink song={song} after={i < fold.items.length - 1 ? "," : ""} />
						</span>
					))}
					{fold.hidden > 0 && " "}
					{fold.hidden > 0 && (
						<button
							type="button"
							className="whitespace-nowrap font-medium text-primary text-xs hover:underline"
							onClick={fold.more}
						>
							{fold.hidden.toLocaleString()} more
						</button>
					)}
				</span>
			)}
		</span>
	);
}

function HeldCounts({ counts }: { counts: readonly HeldCount[] }) {
	// Counts alone fit on one line; with the songs named each op takes its own.
	const named = counts.some((count) => count.songs.length > 0);
	return (
		<span className={cn("flex", named ? "flex-col gap-y-0.5" : "flex-wrap gap-x-2")}>
			{counts.map((count) => (
				<Held key={count.op} count={count} />
			))}
		</span>
	);
}

/** What was done to the subject itself, in its op's colour: "New playlist", "Deleted". */
function ItemWords({ op, words, into }: Extract<Detail, { kind: "item" }>) {
	return (
		<span className={cn("min-w-0 break-words", op !== "change" && OPS[op].text)}>
			{words}
			{into != null && (
				<>
					<ArrowRight
						aria-label="into"
						className="mx-1.5 inline size-3 align-[-1px] text-muted-foreground"
					/>
					<TagName name={into} section="history" className="align-bottom font-medium" />
				</>
			)}
		</span>
	);
}

/**
 * A changed field on a line of its own inside `Change.Details`: its name, then `children`. Beside
 * a control the name stands in the middle of it.
 */
function ChangeField({ label, children }: { label: string; children: ReactNode }) {
	return (
		<>
			<span className="min-w-0 break-words text-muted-foreground text-xs leading-5 [&:has(+*>fieldset)]:leading-[1.875rem]">
				{label}
			</span>
			<span className="min-w-0 text-[0.8125rem] leading-5">{children}</span>
		</>
	);
}

/**
 * A field whose new value the user chooses: what it was, struck, an arrow, and the choice
 * (`children`) in place of the value.
 */
function ChangeAsked({
	label,
	was,
	children,
}: {
	label: string;
	was: string | null;
	children: ReactNode;
}) {
	return (
		<ChangeField label={label}>
			<span className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-1">
				<Was>{was ?? <i>empty</i>}</Was>
				<ArrowRight aria-label="becomes" className="size-3 shrink-0 text-muted-foreground" />
				{children}
			</span>
		</ChangeField>
	);
}

/** A line inside `Change.Details` about the subject itself, which no field names. */
function ChangeLine({ className, children }: { className?: string; children: ReactNode }) {
	return (
		<span className={cn("col-span-2 min-w-0 break-words text-[0.8125rem] leading-5", className)}>
			{children}
		</span>
	);
}

/** One thing that changed, on a line of its own inside `Change.Details`. */
function ChangeDetail({ detail }: { detail: Detail }) {
	switch (detail.kind) {
		case "item":
			return (
				<ChangeLine>
					<ItemWords {...detail} />
				</ChangeLine>
			);
		case "folder":
			return <ChangeLine className="text-muted-foreground">{pathText(detail.path)}</ChangeLine>;
		case "moved":
			return (
				<ChangeLine>
					<ChangeValue change={detail.change} />
				</ChangeLine>
			);
		case "note":
			return <ChangeField label={detail.field}>{detail.text}</ChangeField>;
		case "held":
			return (
				<ChangeField label={detail.of}>
					<HeldCounts counts={detail.counts} />
				</ChangeField>
			);
		case "value":
			return (
				<ChangeField label={detail.field}>
					<ChangeValue change={detail.change} setBy={detail.setBy} />
				</ChangeField>
			);
	}
}

const detailKey = (detail: Detail, index: number) =>
	`${detail.kind}/${detail.kind === "value" || detail.kind === "note" ? detail.field : ""}/${index}`;

/** A row shows this many changes to one thing; past it, the first few and a press for the rest. */
const DETAILS_SHOWN = { most: 8, first: 6 };

/**
 * What changed about one thing, a line for each: the field's name in a column of one width on
 * every page, then its old and new value. `children` are more lines (`Change.Field`).
 */
function ChangeDetails({
	details = [],
	className,
	children,
}: {
	details?: readonly Detail[];
	className?: string;
	children?: ReactNode;
}) {
	const { most, first } = DETAILS_SHOWN;
	const fold = useFold(details, { first: details.length > most ? first : most });
	return (
		<span
			className={cn(
				"grid min-w-0 grid-cols-[4.25rem_minmax(0,1fr)] gap-x-2 gap-y-0.75 @lg/rows:grid-cols-[5.5rem_minmax(0,1fr)] @lg/rows:gap-x-3",
				className,
			)}
		>
			{fold.items.map((detail, index) => (
				<ChangeDetail key={detailKey(detail, index)} detail={detail} />
			))}
			{fold.hidden > 0 && (
				<button
					type="button"
					className="touch-line col-start-2 justify-self-start font-medium text-primary text-xs hover:underline"
					onClick={fold.more}
				>
					{fold.hidden} more
				</button>
			)}
			{children}
		</span>
	);
}

const pieces = (path: string | FolderPath) =>
	typeof path === "string" ? path.split("/").filter(Boolean) : path;

const folderOf = (path: FolderPath) => pathText(path.slice(0, -1));

/**
 * Where a file went: the folder it left, struck, an arrow, the folder it is in now. A rename in
 * one folder shows the two names instead. Both paths in full on hover. `children` draw each side
 * from its path's parts instead, such as `(p) => p.join("/")` for a list of files that needs the
 * whole of both.
 */
function ChangePath({
	was,
	now,
	children,
}: {
	was: string | FolderPath;
	now: string | FolderPath;
	children?: (path: FolderPath) => ReactNode;
}) {
	const from = pieces(was);
	const to = pieces(now);
	const sameFolder = folderOf(from) === folderOf(to);
	const side = children ?? ((path) => (sameFolder ? path.at(-1) : folderOf(path)));
	return (
		<span className="min-w-0" data-hint={`${from.join("/")} → ${to.join("/")}`}>
			<Pair was={side(from)} now={side(to)} />
		</span>
	);
}

/**
 * A count of one op, signed in its colour: `+14`, `−2`. `children` say what it counts, after it;
 * without them a screen reader hears the op's word. Nothing for a count of zero.
 */
function ChangeCount({
	op,
	n,
	className,
	children,
}: {
	op: Op;
	n: number;
	className?: string;
	children?: ReactNode;
}) {
	if (n === 0) {
		return null;
	}
	const look = OPS[op];
	return (
		<span className={cn("whitespace-nowrap tabular-nums", className)}>
			<span aria-hidden={children === undefined} className={cn("font-medium", look.text)}>
				{look.sign}
				{n.toLocaleString()}
			</span>
			{children === undefined ? (
				<span className="sr-only">
					{" "}
					{n.toLocaleString()} {look.word.toLowerCase()}
				</span>
			) : (
				<span className="text-muted-foreground"> {children}</span>
			)}
		</span>
	);
}

/** What changed and by how much, said the same way on every page. */
export const Change = {
	Value: ChangeValue,
	Field: ChangeField,
	Asked: ChangeAsked,
	Line: ChangeLine,
	Detail: ChangeDetail,
	Details: ChangeDetails,
	Path: ChangePath,
	Count: ChangeCount,
};
