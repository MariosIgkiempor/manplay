import { ArrowLeftRight, Check } from "lucide-react";
import type { ReactNode } from "react";
import { Disc } from "#/components/vinyl/disc.tsx";
import { cn } from "#/lib/utils.ts";
import type { RecordTone } from "#/lib/vinyl.ts";

/**
 * The app's states drawn as records and turntables (`styles.css` has their motion). Each one is
 * still under Reduce Motion and still says what it means: the tick on a finished record, the
 * needle on the groove.
 */

/**
 * What a turntable is doing:
 * - `spinning-up`: something is opening or loading. The arm swings in, the platter gets to
 *   speed, the light comes on.
 * - `run-out`: a job is done and nothing is left. The record slows to a stop and its label
 *   turns into a tick.
 * - `warped`: a read failed. The record wobbles and the needle jumps.
 * - `parked`: the thing is gone. No record on the platter, the arm at rest.
 */
export type TurntableState = "spinning-up" | "run-out" | "warped" | "parked";

const TURNTABLE: Record<TurntableState, { className: string; tone: RecordTone; armOn: boolean }> = {
	"spinning-up": { className: "vinyl-spin-up", tone: "cut", armOn: true },
	"run-out": { className: "vinyl-run-out", tone: "ok", armOn: false },
	warped: { className: "vinyl-warped", tone: "bad", armOn: true },
	parked: { className: "vinyl-parked", tone: "blank", armOn: false },
};

/** A turntable seen from above, in one of its states. `icon` is printed on the record's label. */
export function Turntable({ state, icon }: { state: TurntableState; icon?: ReactNode }) {
	const { className, tone, armOn } = TURNTABLE[state];
	return (
		<div
			aria-hidden="true"
			className={cn(
				"relative h-[126px] w-40 shrink-0 rounded-[10px] border border-foreground/12 bg-frame shadow-xs",
				className,
			)}
		>
			{state === "parked" ? (
				<div className="absolute top-2.5 left-3 grid size-[104px] place-items-center rounded-full border border-foreground/10 bg-foreground/5">
					<span className="size-2 rounded-full bg-foreground/25" />
				</div>
			) : (
				<Disc label={tone} className="vinyl-platter absolute top-2.5 left-3 w-[104px]">
					{state === "run-out" ? (
						<Check className="vinyl-tick size-6 text-white" strokeWidth={3} />
					) : (
						<Label icon={icon} />
					)}
				</Disc>
			)}
			<span className="absolute top-[13px] right-[15px] size-[15px] rounded-full border-[3px] border-well bg-foreground/15" />
			<span
				className={cn(
					"vinyl-arm absolute top-5 right-[21px] h-[78px] w-[3.5px] origin-top rounded-full bg-muted-foreground",
					armOn ? "rotate-[27deg]" : "rotate-[4deg]",
				)}
			>
				<span className="absolute -bottom-[5px] -left-[3.5px] h-3 w-[10.5px] rounded-[2px] bg-foreground" />
			</span>
			<span className="absolute bottom-[7px] left-3 size-[5px] rounded-full bg-foreground/15">
				{state === "spinning-up" && (
					<span className="vinyl-light absolute inset-0 rounded-full bg-primary shadow-[0_0_8px_var(--primary)]" />
				)}
			</span>
			<span className="absolute right-3 bottom-1.5 font-mono text-[8px] text-muted-foreground tracking-[0.1em]">
				33 · 45
			</span>
		</div>
	);
}

/** A mark on a record's label, small enough to sit inside it. */
function Label({ icon }: { icon: ReactNode }) {
	if (!icon) {
		return null;
	}
	return <span className="text-white/90 [&_svg]:size-4">{icon}</span>;
}

/** Nothing matched: the needle skips across the grooves. `query` is what was looked for. */
export function NeedleSkip({ query }: { query?: string | undefined }) {
	return (
		<div aria-hidden="true" className="vinyl-skip flex w-40 shrink-0 flex-col items-center gap-1.5">
			<div className="relative h-[110px] w-full overflow-hidden">
				<Disc label="blank" className="vinyl-platter absolute top-1 -left-[50px] w-[200px]" />
				<span className="vinyl-arm absolute top-1.5 left-[92px] h-[67px] w-[3.5px] origin-top rotate-[8deg] rounded-full bg-muted-foreground">
					<span className="absolute -bottom-[5px] -left-[3.5px] size-[10px] rounded-[2px] bg-foreground" />
				</span>
			</div>
			{query && (
				<span className="max-w-full truncate font-mono text-[10px] text-muted-foreground">
					“{query}”
				</span>
			)}
		</div>
	);
}

/** Still empty: a white-label test pressing slides out of a blank sleeve. */
export function TestPressing({ icon }: { icon?: ReactNode }) {
	return (
		<div aria-hidden="true" className="vinyl-press relative h-[126px] w-40 shrink-0">
			<Disc
				label="blank"
				className="vinyl-platter absolute top-2 left-[25px] w-[108px] translate-x-[34px]"
			>
				{icon !== undefined && icon !== null ? (
					<span className="text-foreground/70 dark:text-neutral-700 [&_svg]:size-4">{icon}</span>
				) : (
					<span className="-rotate-12 text-center font-mono text-[6px] text-neutral-700 leading-tight tracking-[0.06em]">
						TEST
						<br />
						PRESSING
					</span>
				)}
			</Disc>
			<div className="absolute top-0.5 left-[17px] grid size-[118px] place-items-center rounded-[4px] border border-foreground/15 border-dashed bg-well shadow-xs">
				<span className="size-10 rounded-full border border-foreground/15 border-dashed" />
			</div>
		</div>
	);
}

/** The spiral a lathe cuts, inward from the edge, in a 140 by 140 box. */
const GROOVE = (() => {
	const turns = 9;
	const steps = turns * 60;
	const points: string[] = [];
	for (let i = 0; i <= steps; i += 1) {
		const angle = (i / 60) * 2 * Math.PI;
		const radius = 64 - (i / steps) * (64 - 24);
		const x = (70 + radius * Math.cos(angle)).toFixed(1);
		const y = (70 + radius * Math.sin(angle)).toFixed(1);
		points.push(`${i === 0 ? "M" : "L"}${x} ${y}`);
	}
	return points.join("");
})();

/**
 * Work under way (analysis, an export, a backup run): a lathe cuts the groove inward as the work
 * goes, with how far along on the label. `progress` runs from 0 to 1.
 */
export function CuttingPlate({ progress }: { progress: number }) {
	const done = Math.min(1, Math.max(0, progress));
	return (
		<div aria-hidden="true" className="vinyl-lathe relative size-[140px] shrink-0">
			<div className="vinyl-platter absolute inset-0 rounded-full bg-vinyl shadow-[0_1px_4px_oklch(0_0_0/25%)]">
				<svg aria-hidden="true" viewBox="0 0 140 140" className="absolute inset-0 size-full">
					<path
						d={GROOVE}
						fill="none"
						stroke="var(--primary)"
						strokeOpacity={0.7}
						strokeWidth={1.1}
						pathLength={1000}
						strokeDasharray={1000}
						strokeDashoffset={1000 * (1 - done)}
					/>
				</svg>
			</div>
			<span
				className="absolute top-1/2 -right-1.5 -mt-1 h-2 w-[58px] rounded-[3px] bg-muted-foreground transition-transform motion-travel"
				style={{ transform: `translateX(${-40 * done}px)` }}
			>
				<span className="absolute -top-[3px] -left-0.5 h-3.5 w-[7px] rounded-[2px] bg-primary" />
			</span>
			<span className="absolute top-1/2 left-1/2 grid size-11 -translate-1/2 place-items-center rounded-full bg-primary font-mono font-semibold text-[11px] text-primary-foreground tabular-nums">
				{Math.round(done * 100)}%
			</span>
		</div>
	);
}

/** A short wait in a row or a button: four bars at 120 BPM, the kick on the one. */
export function BeatLoader({ className }: { className?: string | undefined }) {
	return (
		<span
			aria-hidden="true"
			className={cn("vinyl-beat inline-flex h-3.5 items-center gap-[2px]", className)}
		>
			<i className="h-full w-[3px] rounded-[1px] bg-primary" />
			<i className="h-full w-[3px] rounded-[1px] bg-current" />
			<i className="h-full w-[3px] rounded-[1px] bg-current" />
			<i className="h-full w-[3px] rounded-[1px] bg-current" />
		</span>
	);
}

/** A short wait beside its words: a 16px record turning. */
export function SpinningRecord({ className }: { className?: string | undefined }) {
	return <Disc spin className={cn("size-4", className)} />;
}

/** Where a held record can drop: the slipmat turns under it. */
export function Slipmat({ children, className }: { children?: ReactNode; className?: string }) {
	return (
		<div
			className={cn(
				"relative grid size-40 place-items-center overflow-hidden rounded-full border-2 border-primary/60 border-dashed",
				className,
			)}
		>
			<div aria-hidden="true" className="vinyl-slipmat absolute inset-0 rounded-full" />
			{children && (
				<span className="relative font-mono text-[11px] text-primary uppercase tracking-[0.1em]">
					{children}
				</span>
			)}
		</div>
	);
}

/**
 * Two devices catching up: the second platter runs behind and is nudged until it locks to the
 * first. `lead` and `follow` are the figures beside them, e.g. how many each side holds.
 */
export function BeatMatch({ lead, follow }: { lead?: ReactNode; follow?: ReactNode }) {
	return (
		<div aria-hidden="true" className="flex items-center gap-2.5">
			<Disc label="cut" className="vinyl-match-lead w-14" />
			{(lead !== undefined || follow !== undefined) && (
				<div className="flex flex-col items-center gap-1 font-mono text-[11px] text-muted-foreground tabular-nums">
					<span>{lead}</span>
					<ArrowLeftRight className="size-3 text-primary" />
					<span>{follow}</span>
				</div>
			)}
			<Disc label="plain" className="vinyl-match-follow w-14" />
		</div>
	);
}
