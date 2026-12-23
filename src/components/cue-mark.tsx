import { type Cue, MEMORY_COLOR, PAD_LETTERS, START_COLOR, stamp } from "#/lib/cues.ts";
import { cn } from "#/lib/utils.ts";
import { FIGURE } from "#/lib/vinyl.ts";

const colorOf = (cue: Cue) =>
	cue.main ? START_COLOR : cue.slot === null ? MEMORY_COLOR : cue.color || undefined;

/** What a cue is called on its own: its pad's letter, or which kind of memory cue it is. */
export const cueLabel = (cue: Cue) =>
	cue.slot === null ? (cue.main ? "Start" : "Memory") : (PAD_LETTERS[cue.slot] ?? "");

/** A cue's colour, as its pad is lit. */
export function CueColor({ cue }: { cue: Cue }) {
	const color = colorOf(cue);
	return (
		<span
			aria-hidden
			className={cn("size-2 shrink-0 rounded-sm", color === undefined && "bg-foreground/30")}
			style={{ background: color }}
		/>
	);
}

/** One cue as it is written everywhere: its pad's colour and letter, its time, and its name. */
export function CueMark({ cue, className }: { cue: Cue; className?: string }) {
	return (
		<span className={cn("inline-flex min-w-0 max-w-full items-center gap-1", className)}>
			<CueColor cue={cue} />
			<span className="font-medium">{cueLabel(cue)}</span>
			<span className={FIGURE}>{stamp(cue.start)}</span>
			{cue.name !== "" && <span className="truncate opacity-80">{cue.name}</span>}
		</span>
	);
}
