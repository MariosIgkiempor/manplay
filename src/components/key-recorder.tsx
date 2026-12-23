import { TriangleAlert } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import { FormFooter } from "#/components/form-frame.tsx";
import { Button } from "#/components/ui/button.tsx";
import {
	type Chord,
	chordLabel,
	chordOf,
	chordParts,
	type Held,
	type Modifier,
	modifierCaps,
} from "#/lib/shortcuts.ts";
import { tourTarget } from "#/lib/tutorial-script.ts";
import { setRecording, useMacLabels } from "#/lib/use-shortcuts.ts";
import { cn } from "#/lib/utils.ts";

/** How long a saved key stays lit in the card before it closes. */
const SAVED_FOR_MS = 450;

/** Keycaps in a row, as on the keyboard. `size` "lg" is the recorder's stage. */
export function Caps({
	caps,
	size = "sm",
	tone = "plain",
}: {
	caps: readonly string[];
	size?: "sm" | "lg";
	tone?: "plain" | "lit" | "warn";
}) {
	return (
		<span className={cn("flex items-center", size === "lg" ? "gap-1.5" : "gap-0.5")}>
			{caps.map((cap, i) => (
				<kbd
					// biome-ignore lint/suspicious/noArrayIndexKey: a chord's caps are a fixed sequence
					key={i}
					className={cn(
						"grid place-items-center rounded-md border border-b-2 font-sans tabular-nums transition-colors duration-150",
						size === "lg"
							? "h-10 min-w-10 rounded-lg border-b-[3px] px-2.5 font-medium text-base"
							: "h-6 min-w-6 px-1.5 text-xs",
						tone === "plain" && "border-foreground/15 bg-background text-foreground",
						tone === "lit" && "border-primary/70 bg-primary text-primary-foreground",
						tone === "warn" && "border-warning/60 bg-warning/10 text-warning",
					)}
				>
					{cap}
				</kbd>
			))}
		</span>
	);
}

/** Where the recorder is: waiting for keys, holding a key something else uses, or saved. */
type Stage =
	| { kind: "listening" }
	| { kind: "clash"; chord: Chord; text: string }
	| { kind: "saved"; chord: Chord };

const NOTHING_HELD: Held = { mod: false, alt: false, shift: false };
const heldOf = (e: KeyboardEvent): Held => ({
	mod: e.metaKey || e.ctrlKey,
	alt: e.altKey,
	shift: e.shiftKey,
});

/**
 * Listens while the card waits for keys: the modifiers held light up as they go down, and the
 * first full chord is handed on. Escape closes the card. No other shortcut runs meanwhile.
 */
function useRecorder(
	listening: boolean,
	ignore: Modifier | undefined,
	onHeld: (held: Held) => void,
	onChord: (chord: Chord) => void,
	onCancel: () => void,
) {
	useEffect(() => {
		if (!listening) {
			return;
		}
		setRecording(true);
		const onDown = (e: KeyboardEvent) => {
			e.preventDefault();
			e.stopImmediatePropagation();
			if (e.key === "Escape") {
				onCancel();
				return;
			}
			onHeld(heldOf(e));
			const chord = chordOf(e, ignore === undefined ? {} : { ignore });
			if (chord) {
				onChord(chord);
			}
		};
		const onUp = (e: KeyboardEvent) => onHeld(heldOf(e));
		window.addEventListener("keydown", onDown, true);
		window.addEventListener("keyup", onUp, true);
		return () => {
			window.removeEventListener("keydown", onDown, true);
			window.removeEventListener("keyup", onUp, true);
			setRecording(false);
		};
	}, [listening, ignore, onHeld, onChord, onCancel]);
}

/** The line over the keys. Once saved, `replacing` is already the new key. */
function headingOf(stage: Stage, replacing: Chord | null, mac: boolean): string {
	if (stage.kind === "saved") {
		return "Saved";
	}
	return replacing ? `Replacing ${chordLabel(replacing, mac)}` : "A new key";
}

/**
 * Records one key, after Raycast's hotkey recorder: the keys show as big keycaps while held, a
 * free key saves at once, and one already in use says what will lose it before "Use anyway".
 */
export function KeyRecorder({
	open,
	replacing,
	ignore,
	clash,
	save,
	actions,
	onClose,
}: {
	/** Whether its card is open: one on its way out hears no keys. */
	open: boolean;
	/** The key being changed, or null for a new one. */
	replacing: Chord | null;
	/** A held modifier that is not part of the key (the action takes a finer step with it). */
	ignore?: Modifier | undefined;
	/** What already uses `chord` and what will happen to it, or null when it is free. */
	clash: (chord: Chord) => string | null;
	save: (chord: Chord) => void;
	/** Buttons at the card's foot beside "esc to cancel": taking the key off, back to default. */
	actions?: ReactNode;
	onClose: () => void;
}) {
	const mac = useMacLabels();
	const [stage, setStage] = useState<Stage>({ kind: "listening" });
	const [held, setHeld] = useState<Held>(NOTHING_HELD);
	const [wasOpen, setWasOpen] = useState(open);
	if (open !== wasOpen) {
		setWasOpen(open);
		// Opened again before it had gone, it listens for another key.
		if (open) {
			setStage({ kind: "listening" });
			setHeld(NOTHING_HELD);
		}
	}

	const keep = (chord: Chord) => {
		save(chord);
		setStage({ kind: "saved", chord });
	};
	const onChord = (chord: Chord) => {
		if (chord === replacing) {
			onClose();
			return;
		}
		const text = clash(chord);
		if (text === null) {
			keep(chord);
		} else {
			setStage({ kind: "clash", chord, text });
		}
	};
	useRecorder(open && stage.kind === "listening", ignore, setHeld, onChord, onClose);

	useEffect(() => {
		if (stage.kind !== "saved") {
			return;
		}
		const timer = setTimeout(onClose, SAVED_FOR_MS);
		return () => clearTimeout(timer);
	}, [stage, onClose]);

	const live = modifierCaps(held, mac);
	return (
		<div className="space-y-3">
			<p className="px-0.5 text-muted-foreground text-xs">{headingOf(stage, replacing, mac)}</p>

			<div
				{...tourTarget("key-recorder")}
				className={cn(
					"grid h-20 place-items-center rounded-lg border bg-muted/40 transition-colors",
					stage.kind === "clash" && "border-warning/40 bg-warning/5",
				)}
			>
				{stage.kind === "listening" &&
					(live.length > 0 ? (
						<Caps caps={[...live, "…"]} size="lg" />
					) : (
						<span className="flex items-center gap-2 text-muted-foreground text-sm">
							<span className="size-1.5 animate-pulse rounded-full bg-primary motion-reduce:animate-none" />
							Press a shortcut
						</span>
					))}
				{stage.kind === "clash" && (
					<span className="animate-keycap-shake motion-reduce:animate-none">
						<Caps caps={chordParts(stage.chord, mac)} size="lg" tone="warn" />
					</span>
				)}
				{stage.kind === "saved" && (
					<Caps caps={chordParts(stage.chord, mac)} size="lg" tone="lit" />
				)}
			</div>

			{stage.kind === "clash" && (
				<p className="flex gap-1.5 text-warning text-xs leading-relaxed">
					<TriangleAlert className="mt-0.5 size-3.5 shrink-0" />
					<span>{stage.text}</span>
				</p>
			)}
			{stage.kind === "clash" ? (
				<FormFooter>
					<Button size="sm" variant="ghost" onClick={() => setStage({ kind: "listening" })}>
						Try another
					</Button>
					<Button size="sm" onClick={() => keep(stage.chord)}>
						Use anyway
					</Button>
				</FormFooter>
			) : (
				<FormFooter
					status={
						<span className="flex items-center gap-1 text-xs">
							<Caps caps={["esc"]} /> to cancel
						</span>
					}
				>
					{actions}
				</FormFooter>
			)}
		</div>
	);
}
