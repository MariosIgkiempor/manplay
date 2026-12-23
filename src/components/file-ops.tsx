import { type CSSProperties, createContext, type ReactNode, useContext } from "react";
import { Change, OpMark } from "#/components/change.tsx";
import { formatBytes } from "#/lib/format.ts";
import { countOps, type Op } from "#/lib/ops.ts";
import { pathParts } from "#/lib/path-parts.ts";
import { cn } from "#/lib/utils.ts";

/** One file and what happens, or happened, to it. */
export interface FileOp {
	/** Unique in its list. */
	key: string;
	op: Op;
	/** Where it is, or where it lands: `Artist/Album/song.mp3`, or those parts. */
	path: string | readonly string[];
	/** Where it was, for a file moved or renamed. */
	from?: string | readonly string[] | null | undefined;
	/** In bytes; null or left out when not known. */
	size?: number | null | undefined;
}

/** Which files of a plan are ticked, and the presses that change it. */
export interface FilePick<T extends FileOp = FileOp> {
	picked: (file: T) => boolean;
	toggle: (file: T) => void;
	/** Ticks (`on`) or unticks every file given. */
	toggleAll: (files: readonly T[], on: boolean) => void;
	/** Whether a group's tick-all covers the file; every file when left out. */
	bulk?: (file: T) => boolean;
	/** Its tick cannot be pressed now. */
	locked?: (file: T) => boolean;
}

interface FileOpsValue {
	files: readonly FileOp[];
	pick: FilePick | null;
}

const FileOpsContext = createContext<FileOpsValue>({ files: [], pick: null });

const RowContext = createContext<FileOp | null>(null);

/** The file of the row it is called in, as the caller gave it (with its own fields). */
function useFileOp<T extends FileOp = FileOp>(): T {
	const file = useContext(RowContext);
	if (file === null) {
		throw new Error("A file row's parts go inside <FileOps.Row> or <FileOps.Rows>");
	}
	// The row holds one of the files its caller passed as `T`.
	return file as T;
}

/**
 * Files and what happens to each, for the parts inside to show: `<FileOps files={files}>
 * <FileOps.Rows><FileMark /><FilePath /><FileSize /></FileOps.Rows></FileOps>`. With `pick` the
 * files are a plan the user ticks (`FileOps.Tick`, `FileOps.Group`).
 */
export function FileOps<T extends FileOp>({
	files,
	pick,
	children,
}: {
	files: readonly T[];
	pick?: FilePick<T> | undefined;
	children: ReactNode;
}) {
	// The pick is only ever handed files from this list or rows its caller made of the same `T`.
	const value: FileOpsValue = { files, pick: (pick as FilePick | undefined) ?? null };
	return <FileOpsContext value={value}>{children}</FileOpsContext>;
}

/** One file's row: the parts inside show it. For rows laid out among other lines, such as a tree. */
function FileRow<T extends FileOp>({ file, children }: { file: T; children: ReactNode }) {
	return <RowContext value={file}>{children}</RowContext>;
}

/**
 * A row for each file: `children` are its parts, the same for every row, or a function of the
 * file when rows differ.
 */
function FileRows<T extends FileOp>({
	children,
}: {
	children: ReactNode | ((file: T) => ReactNode);
}) {
	// The files are the `T`s given to the enclosing FileOps.
	const files = useContext(FileOpsContext).files as readonly T[];
	return files.map((file) => (
		<FileRow key={file.key} file={file}>
			{typeof children === "function" ? children(file) : children}
		</FileRow>
	));
}

/** A box ticked, unticked or (`some`) partly ticked. */
export function TickBox({
	id,
	label,
	on,
	some = false,
	disabled = false,
	onChange,
	className,
}: {
	id?: string;
	label: string;
	on: boolean;
	some?: boolean;
	disabled?: boolean;
	onChange: () => void;
	className?: string | undefined;
}) {
	return (
		<input
			id={id}
			type="checkbox"
			aria-label={label}
			className={cn("size-3.5 shrink-0 accent-primary", className)}
			checked={on}
			disabled={disabled}
			ref={(el) => {
				if (el) {
					el.indeterminate = some;
				}
			}}
			onChange={onChange}
		/>
	);
}

/** One box for several changes, `on` of the `of` ticked; nothing when there are none to tick. */
export function TickAll({
	label,
	on,
	of,
	disabled = false,
	onAll,
}: {
	label: string;
	on: number;
	of: number;
	disabled?: boolean;
	/** Ticks them all, or unticks them all when they already are. */
	onAll: (on: boolean) => void;
}) {
	return of === 0 ? null : (
		<TickBox
			label={label}
			on={on === of}
			some={on > 0 && on < of}
			disabled={disabled}
			onChange={() => onAll(on !== of)}
		/>
	);
}

const joined = (path: FileOp["path"]) => (typeof path === "string" ? path : path.join("/"));

/** The row's tick, named by its path; nothing when the files are not a plan to tick. */
function FileTick({ className }: { className?: string }) {
	const { pick } = useContext(FileOpsContext);
	const file = useFileOp();
	if (pick === null) {
		return null;
	}
	return (
		<TickBox
			label={joined(file.path)}
			on={pick.picked(file)}
			disabled={pick.locked?.(file) ?? false}
			onChange={() => pick.toggle(file)}
			className={className}
		/>
	);
}

/**
 * A folder's or a section's heading: `children` name it, then a count of each op under it and a
 * box that ticks them all. `files` are the ones under it, all of them when left out.
 */
function FileGroup({
	files: under,
	label,
	className,
	style,
	children,
}: {
	files?: readonly FileOp[];
	/** What the tick-all box does, for a screen reader: "Select all in Bicep/Isles". */
	label: string;
	className?: string;
	style?: CSSProperties;
	children: ReactNode;
}) {
	const { files, pick } = useContext(FileOpsContext);
	const mine = under ?? files;
	// A file nothing happens to is not counted.
	const counts = countOps(mine).filter((c) => c.op !== "skip");
	const ticks = pick === null ? [] : mine.filter((f) => pick.bulk?.(f) ?? true);
	return (
		<div className={cn("flex min-w-0 items-center gap-2", className)} style={style}>
			{children}
			<span className="ml-auto flex shrink-0 gap-2 font-mono text-2xs">
				{counts.map((c) => (
					<Change.Count key={c.op} op={c.op} n={c.n} />
				))}
			</span>
			{pick !== null && (
				<TickAll
					label={label}
					on={ticks.filter(pick.picked).length}
					of={ticks.length}
					disabled={ticks.every((f) => pick.locked?.(f) ?? false)}
					onAll={(on) => pick.toggleAll(ticks, on)}
				/>
			)}
		</div>
	);
}

/** The row's op as its sign, in its colour. */
export function FileMark({ className }: { className?: string }) {
	return <OpMark op={useFileOp().op} className={cn(className)} />;
}

/**
 * Where the row's file is: its whole path with the folders and extension muted and the name at
 * full strength, or with `nameOnly` its name alone (in a list under its folder). A file that moved
 * shows where it went from (`Change.Path`) unless `nameOnly`.
 */
export function FilePath({
	nameOnly = false,
	className,
}: {
	nameOnly?: boolean;
	className?: string;
}) {
	const { path, from } = useFileOp();
	if (from && !nameOnly) {
		return <Change.Path was={from} now={path} />;
	}
	const { folders, name, ext } = pathParts(joined(path));
	// The name takes the colour around it, so a row that mutes or strikes itself mutes it too.
	return (
		<span className={cn("min-w-0 break-words", className)}>
			{!nameOnly && folders !== "" && <span className="text-muted-foreground">{folders}</span>}
			{name}
			{ext !== "" && <span className="text-muted-foreground">{ext}</span>}
		</span>
	);
}

/** How big the row's file is; nothing when not known. */
export function FileSize({ className }: { className?: string }) {
	const { size } = useFileOp();
	if (size === null || size === undefined) {
		return null;
	}
	return (
		<span className={cn("shrink-0 text-muted-foreground text-xs tabular-nums", className)}>
			{formatBytes(size)}
		</span>
	);
}

FileOps.Rows = FileRows;
FileOps.Row = FileRow;
FileOps.Tick = FileTick;
FileOps.Group = FileGroup;
