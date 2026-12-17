import { Undo2 } from "lucide-react";
import { useEffect, useState } from "react";
import { useUndo } from "#/context/undo-context.ts";

const SHOWN_MS = 6000;

/** The last action, for a few seconds after it, as a bar that takes it back. */
export function PhoneUndo() {
	const { canUndo, label, undo, recorded } = useUndo();
	const [dismissed, setDismissed] = useState(recorded);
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
		<div className="shrink-0 bg-canvas px-2 pt-2">
			<button
				type="button"
				key={recorded}
				onClick={() => {
					setDismissed(recorded);
					void undo();
				}}
				className="flex h-10 w-full animate-undo-arrive items-center gap-2 rounded-lg bg-muted px-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring/60 motion-reduce:animate-none [&_svg]:size-4"
			>
				<Undo2 className="shrink-0" />
				<span className="truncate">Undo {label}</span>
			</button>
		</div>
	);
}
