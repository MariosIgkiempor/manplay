import { createContext, useContext } from "react";
import type { ShortcutId } from "#/lib/shortcuts.ts";
import { useShortcutLabel } from "#/lib/use-shortcuts.ts";
import { cn } from "#/lib/utils.ts";

/** Whether Perform's controls carry their key on the keyboard, as its view asks. */
export const ShortcutsShown = createContext(false);

/**
 * A control's key on the keyboard, small, under what the control says. Nothing while the view hides
 * them; an action with no key keeps the room, so controls beside each other stay level.
 */
export function ShortcutCap({ shortcut }: { shortcut: ShortcutId }) {
	const shown = useContext(ShortcutsShown);
	const label = useShortcutLabel(shortcut);
	if (!shown) {
		return null;
	}
	return (
		<span
			// The control's hover text says it too, and its name must not change with the view.
			aria-hidden="true"
			className={cn(
				"grid h-3 min-w-3.5 place-items-center rounded-[3px] border border-current/25 px-0.5 font-medium font-sans text-3xs text-muted-foreground leading-none",
				label === null && "invisible",
			)}
		>
			{/* "Shift+" is wider than a key. */}
			{label?.replace("Shift+", "⇧")}
		</span>
	);
}
