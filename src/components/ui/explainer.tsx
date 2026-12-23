import {
	ArrowUpRight,
	Check,
	Info,
	type LucideIcon,
	RefreshCw,
	TriangleAlert,
	X,
} from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "#/lib/utils.ts";

/**
 * What happens to something an action or setting touches:
 * - `changed`: is rewritten or redone.
 * - `sent`: leaves this computer.
 * - `lost`: is removed or cleared.
 * - `kept`: stays as it is.
 * - `warn`: worth knowing before going on.
 * - `info`: plain detail.
 */
export type EffectTone = "changed" | "sent" | "lost" | "kept" | "warn" | "info";

/** One thing touched, and optionally a line on how. */
export interface Effect {
	tone: EffectTone;
	what: ReactNode;
	detail?: ReactNode;
}

interface ToneLook {
	/** The group's name in the card. */
	label: string;
	icon: LucideIcon;
	/** Colour of the mark and the group's name. */
	text: string;
	/** Tint behind the mark. */
	tint: string;
}

/** In the order the card lists them: what changes first, what stays last. */
const TONE_ORDER: readonly EffectTone[] = ["changed", "sent", "lost", "kept", "warn", "info"];

const TONES: Record<EffectTone, ToneLook> = {
	changed: { label: "Redone", icon: RefreshCw, text: "text-primary-ink", tint: "bg-primary/15" },
	sent: { label: "Sent out", icon: ArrowUpRight, text: "text-warning", tint: "bg-warning/15" },
	lost: { label: "Removed", icon: X, text: "text-destructive", tint: "bg-destructive/15" },
	kept: { label: "Kept", icon: Check, text: "text-success", tint: "bg-success/15" },
	warn: {
		label: "Worth knowing",
		icon: TriangleAlert,
		text: "text-warning",
		tint: "bg-warning/15",
	},
	info: { label: "Details", icon: Info, text: "text-muted-foreground", tint: "bg-muted" },
};

/** The effects in card order, grouped by tone; tones with nothing are left out. */
export function groupEffects(
	effects: readonly Effect[],
): { tone: EffectTone; effects: Effect[] }[] {
	return TONE_ORDER.map((tone) => ({
		tone,
		effects: effects.filter((e) => e.tone === tone),
	})).filter((group) => group.effects.length > 0);
}

/** A tone's mark: its icon on a round tint. */
function ToneMark({ tone }: { tone: EffectTone }) {
	const { icon: Icon, text, tint } = TONES[tone];
	return (
		<span
			aria-hidden
			className={cn("grid size-4 shrink-0 place-items-center rounded-full", tint, text)}
		>
			<Icon className="size-2.5" strokeWidth={2.75} />
		</span>
	);
}

/**
 * The effects as a list grouped by what happens to them: each group its mark and name, then what
 * it touches, each with its line of detail.
 */
export function EffectList({ effects }: { effects: readonly Effect[] }) {
	return (
		<div className="space-y-3">
			{groupEffects(effects).map(({ tone, effects: inGroup }) => (
				<section key={tone} aria-label={TONES[tone].label}>
					<h3
						className={cn(
							"flex items-center gap-1.5 font-medium text-2xs uppercase tracking-wide",
							TONES[tone].text,
						)}
					>
						<ToneMark tone={tone} />
						{TONES[tone].label}
					</h3>
					<ul className="mt-1 space-y-1 pl-5.5">
						{inGroup.map((effect, index) => (
							// Effects are fixed lists written in place; their order is their identity.
							// biome-ignore lint/suspicious/noArrayIndexKey: see above
							<li key={index} className="text-foreground text-sm leading-snug">
								{effect.what}
								{effect.detail && (
									<span className="mt-0.5 block text-muted-foreground text-xs leading-snug">
										{effect.detail}
									</span>
								)}
							</li>
						))}
					</ul>
				</section>
			))}
		</div>
	);
}
