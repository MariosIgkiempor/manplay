import { type LucideIcon, Repeat1, Repeat as RepeatIcon, Shuffle } from "lucide-react";
import { Button } from "#/components/ui/button.tsx";
import { usePlayer } from "#/context/player-context.ts";
import { nextRepeat, type Repeat } from "#/lib/audio-engine.ts";
import { useShortcutHint } from "#/lib/use-shortcuts.ts";
import { cn } from "#/lib/utils.ts";

/** How the repeat button shows each setting, and what pressing it does next. */
const REPEAT_LOOK: Record<Repeat, { icon: LucideIcon; label: string; hint: string }> = {
	off: { icon: RepeatIcon, label: "Repeat: off", hint: "Repeat the queue" },
	all: { icon: RepeatIcon, label: "Repeat: the queue", hint: "Repeat this song instead" },
	one: { icon: Repeat1, label: "Repeat: this song", hint: "Stop repeating" },
};

/** Shuffle, lit while on. `className` sizes it. */
export function ShuffleButton({ className }: { className?: string }) {
	const p = usePlayer();
	const hint = useShortcutHint("shuffle", p.shuffle ? "Play in order" : "Shuffle");
	return (
		<Button
			variant="ghost"
			size="icon"
			aria-label="Shuffle"
			aria-pressed={p.shuffle}
			data-hint={hint}
			className={cn(p.shuffle ? "text-primary" : "text-muted-foreground", className)}
			onClick={() => p.setShuffle(!p.shuffle)}
		>
			<Shuffle />
		</Button>
	);
}

/** Repeat, going off, the queue, this song and round again; lit while it repeats. */
export function RepeatButton({ className }: { className?: string }) {
	const p = usePlayer();
	const look = REPEAT_LOOK[p.repeat];
	const hint = useShortcutHint("repeat", look.hint);
	const Icon = look.icon;
	return (
		<Button
			variant="ghost"
			size="icon"
			aria-label={look.label}
			aria-pressed={p.repeat !== "off"}
			data-hint={hint}
			className={cn(p.repeat === "off" ? "text-muted-foreground" : "text-primary", className)}
			onClick={() => p.setRepeat(nextRepeat(p.repeat))}
		>
			<Icon />
		</Button>
	);
}
