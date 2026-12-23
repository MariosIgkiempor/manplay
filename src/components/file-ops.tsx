import type { CSSProperties, ReactNode } from "react";
import { Change } from "#/components/change.tsx";
import { countOps, type Op } from "#/lib/ops.ts";
import { cn } from "#/lib/utils.ts";

/** One file and what will happen to it. */
export interface FileOp {
	/** Unique in its list. */
	key: string;
	op: Op;
}

/** Which files of a plan are ticked, and the presses that change it. */
export interface FilePick<T extends FileOp = FileOp> {
	picked: (file: T) => boolean;
	/** Ticks (`on`) or unticks every file given. */
	toggleAll: (files: readonly T[], on: boolean) => void;
	/** Whether a group's tick-all covers the file; every file when left out. */
	bulk?: (file: T) => boolean;
	/** Its tick cannot be pressed now. */
	locked?: (file: T) => boolean;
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

/**
 * The heading of the files in a folder: `children` name it, then a count of each op under it and a
 * box that ticks them all. The files are `Timeline.Row`s under it.
 */
export function FileGroup<T extends FileOp>({
	files,
	pick,
	label,
	className,
	style,
	children,
}: {
	files: readonly T[];
	pick: FilePick<T>;
	/** What the tick-all box does, for a screen reader: "Select all in Bicep/Isles". */
	label: string;
	className?: string;
	style?: CSSProperties;
	children: ReactNode;
}) {
	// A file nothing happens to is not counted.
	const counts = countOps(files).filter((c) => c.op !== "skip");
	const ticks = files.filter((f) => pick.bulk?.(f) ?? true);
	return (
		<div className={cn("flex min-w-0 items-center gap-2", className)} style={style}>
			{children}
			<span className="ml-auto flex shrink-0 gap-2 text-xs">
				{counts.map((c) => (
					<Change.Count key={c.op} op={c.op} n={c.n} />
				))}
			</span>
			<TickAll
				label={label}
				on={ticks.filter(pick.picked).length}
				of={ticks.length}
				disabled={ticks.every((f) => pick.locked?.(f) ?? false)}
				onAll={(on) => pick.toggleAll(ticks, on)}
			/>
		</div>
	);
}
