import { type RefObject, useEffect, useRef } from "react";
import type { ControlPosition } from "#/lib/api.ts";
import { wheelTurned } from "#/lib/perform-controls.ts";

/** Turns a knob or fader at `value` by scrolling over it, in place of the page's scrolling. */
export function useWheelTurn(
	value: number,
	onTurn: (next: ControlPosition) => void,
	disabled: boolean,
): RefObject<HTMLDivElement | null> {
	const ref = useRef<HTMLDivElement>(null);
	// Several scrolls can come before the control is drawn again; each goes on from the last.
	const latest = useRef({ value, onTurn });
	latest.current = { value, onTurn };
	useEffect(() => {
		const element = ref.current;
		if (!element || disabled) {
			return;
		}
		const onWheel = (e: WheelEvent) => {
			// ⌃ is a pinch, which zooms.
			if (e.ctrlKey) {
				return;
			}
			e.preventDefault();
			const next = wheelTurned(latest.current.value, e, e.shiftKey);
			if (next !== latest.current.value) {
				latest.current.value = next;
				latest.current.onTurn(next);
			}
		};
		// React's own wheel handlers are passive: they cannot keep the page from scrolling.
		element.addEventListener("wheel", onWheel, { passive: false });
		return () => element.removeEventListener("wheel", onWheel);
	}, [disabled]);
	return ref;
}
