import { Undo2 } from "lucide-react";
import { useEffect, useState } from "react";
import { useUndo } from "#/context/undo-context.ts";
import { useExitGhost } from "#/lib/exit-ghost.ts";

const SHOWN_MS = 6000;

/** The last action, for a few seconds after it, as a card over the small player that takes it back. */
export function PhoneUndo() {
	const { canUndo, label, undo, recorded } = useUndo();
	const [dismissed, setDismissed] = useState(recorded);
	const leave = useExitGhost();
	const shown = canUndo && label !== null && recorded !== dismissed;
	useEffect(() => {
		if (!shown) {
			return undefined;
		}
		const timer = window.setTimeout(() => setDismissed(recorded), SHOWN_MS);
		return () => window.clearTimeout(timer);
	}, [shown, recorded]);
	if (!shown) {
		return null;
	}
	return (
		<button
			ref={leave}
			type="button"
			key={recorded}
			onClick={() => {
				setDismissed(recorded);
				void undo();
			}}
			className="press-squash flex h-12 w-full animate-in items-center gap-3 rounded-2xl border border-foreground/10 bg-frame/95 px-4 text-left text-sm shadow-[0_8px_24px_-8px_oklch(0_0_0/35%)] outline-none backdrop-blur-md fade-in-0 slide-in-from-bottom-4 zoom-in-95 motion-pop focus-visible:ring-2 focus-visible:ring-ring/60 motion-reduce:animate-none"
		>
			<Undo2 aria-hidden="true" className="size-4.5 shrink-0 text-primary" />
			<span className="min-w-0 truncate">
				<span className="font-semibold">Undo</span> {label}
			</span>
		</button>
	);
}
