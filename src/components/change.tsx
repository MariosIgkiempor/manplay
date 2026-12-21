import { ArrowRight } from "lucide-react";
import type { ReactNode } from "react";
import { FieldDiffs } from "#/components/tag-diff.tsx";
import { OPS, type Op } from "#/lib/ops.ts";
import { fieldDiff, type TagValue } from "#/lib/tag-change.ts";
import { cn } from "#/lib/utils.ts";

/** An op's sign in its colour, in a column of its own before a line. */
export function OpMark({ op, className }: { op: Op; className?: string }) {
	return (
		<span
			aria-hidden="true"
			className={cn("w-3 shrink-0 text-center font-semibold", OPS[op].text, className)}
		>
			{OPS[op].sign}
		</span>
	);
}

/**
 * A field that changed, from `was` to `now`: a value put in as a green pill, one taken out red and
 * struck, one changed in place on one line with only the difference marked. Nothing when the
 * value is the same.
 */
export function Change({ field, was, now }: { field: string; was: TagValue; now: TagValue }) {
	const diff = fieldDiff(field, was, now);
	return diff && <FieldDiffs diffs={[diff]} />;
}

/** A field's value changed in place, as one line of text with only the difference marked. */
function ChangeWords({ field, was, now }: { field: string; was: string; now: string }) {
	if (was === now) {
		return null;
	}
	return <FieldDiffs diffs={[{ field, parts: [{ kind: "renamed", from: was, to: now }] }]} />;
}

const pieces = (path: string | readonly string[]) =>
	typeof path === "string" ? path.split("/").filter(Boolean) : path;

const folderOf = (rel: readonly string[]) => rel.slice(0, -1).join(" / ") || "(top level)";

/**
 * Where a file went: the folder it left, struck, an arrow, the folder it is in now. A rename in
 * one folder shows the two names instead. Both paths in full on hover. `children` draw each side
 * from its path's parts instead, such as `(p) => p.join("/")` for a list of files that needs the
 * whole of both.
 */
function ChangePath({
	was,
	now,
	field,
	children,
}: {
	was: string | readonly string[];
	now: string | readonly string[];
	/** Its name before it, as a field's: "File". */
	field?: string;
	children?: (path: readonly string[]) => ReactNode;
}) {
	const from = pieces(was);
	const to = pieces(now);
	const sameFolder = folderOf(from) === folderOf(to);
	const side = (path: readonly string[]) => {
		if (children) {
			return children(path);
		}
		return sameFolder ? path.at(-1) : folderOf(path);
	};
	const line = (
		<span
			className="flex min-w-0 flex-wrap items-center gap-x-1.5"
			data-hint={`${from.join("/")} → ${to.join("/")}`}
		>
			<span className="break-words text-muted-foreground line-through decoration-muted-foreground/50">
				{side(from)}
			</span>
			<ArrowRight aria-hidden="true" className={cn("size-3 shrink-0", OPS.move.text)} />
			<span className="break-words text-foreground">{side(to)}</span>
		</span>
	);
	if (field === undefined) {
		return line;
	}
	return (
		<span className="flex min-w-0 items-baseline gap-2 text-xs">
			<span className="shrink-0 text-muted-foreground">{field}</span>
			{line}
		</span>
	);
}

/** What was done, in words, behind its op's sign: "+ Added 6 songs to Friday warmup". */
function ChangeLine({ op, children }: { op: Op; children: ReactNode }) {
	return (
		<span className="flex items-baseline gap-2 text-sm">
			<OpMark op={op} />
			<span className="min-w-0">{children}</span>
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

Change.Words = ChangeWords;
Change.Path = ChangePath;
Change.Line = ChangeLine;
Change.Count = ChangeCount;
