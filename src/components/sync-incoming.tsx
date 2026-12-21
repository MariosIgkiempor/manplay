import { Check } from "lucide-react";
import type { ReactNode } from "react";
import type { FieldMerge, Resolution, Side } from "#/lib/api.ts";
import { formatBytes } from "#/lib/format.ts";
import { TRASH } from "#/lib/platform.ts";
import type { IncomingAction } from "#/lib/sync-choices.ts";
import { labelOf } from "#/lib/tag-preview.ts";
import { cn } from "#/lib/utils.ts";

const nameOf = (a: IncomingAction) => a.rel.at(-1) ?? "";

const Empty = () => <span className="text-muted-foreground italic">empty</span>;

/**
 * One of the two answers to "which stays?": a card with a round mark, who it belongs to, and what
 * it holds. The chosen one is outlined and filled in the accent; once one is chosen the other dims.
 */
export function OptionCard({
	who,
	children,
	aside,
	chosen,
	decided,
	label,
	onChoose,
}: {
	/** Whose it is: "Yours", the destination's name. */
	who: string;
	/** What it holds: a tag's value, or nothing for a whole copy. */
	children?: ReactNode;
	/** At the card's right end, such as the copy's size. */
	aside?: ReactNode;
	chosen: boolean;
	/** One of the two is chosen. */
	decided: boolean;
	label: string;
	onChoose: () => void;
}) {
	return (
		<button
			type="button"
			aria-pressed={chosen}
			aria-label={label}
			onClick={onChoose}
			className={cn(
				"flex min-w-0 cursor-pointer items-start gap-2 rounded-lg border bg-background px-2.5 py-2 text-left text-sm outline-none transition-colors hover:border-ring/50 hover:bg-muted/50 focus-visible:ring-3 focus-visible:ring-ring/50",
				chosen && "border-primary bg-primary/5 hover:border-primary hover:bg-primary/5",
				decided && !chosen && "text-muted-foreground",
			)}
		>
			<span
				aria-hidden="true"
				className={cn(
					"mt-0.5 grid size-3.5 shrink-0 place-items-center rounded-full border",
					chosen ? "border-primary bg-primary text-primary-foreground" : "border-input",
				)}
			>
				{chosen && <Check className="size-2.5" strokeWidth={3} />}
			</span>
			<span className="min-w-0 flex-1">
				<span className="block text-muted-foreground text-xs">{who}</span>
				{children !== undefined && (
					<span className={cn("block break-words", chosen && "font-medium")}>{children}</span>
				)}
			</span>
			{aside && (
				<span className="shrink-0 text-muted-foreground text-xs tabular-nums">{aside}</span>
			)}
		</button>
	);
}

/**
 * Each tag both sides edited, with what it held at the last sync, and yours and theirs to choose
 * between.
 */
export function MergeTable({
	fields,
	choice,
	theirs = "Theirs",
	onChoose,
}: {
	fields: readonly FieldMerge[];
	choice: Resolution | undefined;
	/** Whose the other copy is: the destination's name. */
	theirs?: string | undefined;
	onChoose: (next: Resolution) => void;
}) {
	const pick = (field: string, side: Side) =>
		onChoose({ ...choice, fields: { ...choice?.fields, [field]: side } });
	return (
		<div className="space-y-2.5">
			{fields.map((f) => {
				const side = f.side ?? choice?.fields[f.field] ?? null;
				const name = labelOf(f.field);
				return (
					<fieldset key={f.field} className="min-w-0 space-y-1">
						<legend className="flex w-full items-baseline gap-2 text-xs">
							<span className="font-medium">{name}</span>
							<span className="min-w-0 truncate text-muted-foreground">
								was {f.base ?? <Empty />} at the last sync
							</span>
						</legend>
						<div className="grid grid-cols-2 gap-2">
							<OptionCard
								who="Yours"
								chosen={side === "mine"}
								decided={side !== null}
								label={`Keep yours for ${name}`}
								onChoose={() => pick(f.field, "mine")}
							>
								{f.mine ?? <Empty />}
							</OptionCard>
							<OptionCard
								who={theirs}
								chosen={side === "theirs"}
								decided={side !== null}
								label={`Take ${theirs}'s for ${name}`}
								onChoose={() => pick(f.field, "theirs")}
							>
								{f.theirs ?? <Empty />}
							</OptionCard>
						</div>
					</fieldset>
				);
			})}
		</div>
	);
}

/** Keep mine (push) or keep theirs (update) for a file whose audio or artwork changed on both sides. */
export function ConflictChoice({
	action,
	choice,
	theirs = "Theirs",
	onChoose,
}: {
	action: IncomingAction;
	choice: Resolution | undefined;
	/** Whose the other copy is: the destination's name. */
	theirs?: string | undefined;
	onChoose: (next: Resolution) => void;
}) {
	const options: { side: Side; who: string; size: number | null; result: string }[] = [
		{
			side: "mine",
			who: "Keep yours",
			size: action.localSize,
			result: "Yours replaces the copy there, which is backed up first.",
		},
		{
			side: "theirs",
			who: theirs === "Theirs" ? "Keep theirs" : `Keep the ${theirs} copy`,
			size: action.size,
			result: `Theirs replaces your file, which goes to the ${TRASH}.`,
		},
	];
	const kept = choice?.keep;
	return (
		<fieldset className="min-w-0 space-y-1">
			<legend className="sr-only">Which copy of {nameOf(action)} stays</legend>
			<div className="grid grid-cols-2 gap-2">
				{options.map((o) => (
					<OptionCard
						key={o.side}
						who={o.who}
						aside={o.size === null ? undefined : formatBytes(o.size)}
						chosen={kept === o.side}
						decided={kept !== undefined}
						label={o.who}
						onChoose={() => onChoose({ ...choice, fields: choice?.fields ?? {}, keep: o.side })}
					/>
				))}
			</div>
			<p className="text-muted-foreground text-xs">
				{options.find((o) => o.side === kept)?.result ?? "Choose which copy stays."}
			</p>
		</fieldset>
	);
}
