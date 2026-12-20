import { useEffect, useState } from "react";
import { flushSync } from "react-dom";

type Pixels = number;

/** Less than this covers nothing: a rounding. The bar over a hardware keyboard covers more. */
const LEAST_COVERED: Pixels = 10;
/** How much of the window's foot the keyboard covers, on the root element for styles to use. */
const KEYBOARD_PROPERTY = "--keyboard";
/** Room left over a field, and under it for what it suggests. */
const FIELD_ROOM = "16px 160px";

/**
 * How much of a window `windowHeight` tall the keyboard covers, when `shown` of it is left. Nothing
 * while the page is pinched larger, which also shows less of it.
 */
export function keyboardInset(windowHeight: Pixels, shown: Pixels, zoom: number): Pixels {
	const covered = Math.round(windowHeight - shown);
	return zoom > 1.01 || covered < LEAST_COVERED ? 0 : covered;
}

/** Scrolls the field being typed in into the room the keyboard leaves. */
function showField() {
	// An iPhone moves the whole app up to show a field, which by now has room of its own.
	window.scrollTo(0, 0);
	const field = document.activeElement;
	if (field instanceof HTMLElement && field.matches("input, textarea, [contenteditable=true]")) {
		field.style.scrollMarginBlock = FIELD_ROOM;
		field.scrollIntoView({ block: "nearest" });
	}
}

/**
 * Keeps `--keyboard` at the height of the keyboard over the app, and says whether there is one.
 * An iPhone lays its keyboard over the page without making the page any smaller.
 */
export function useKeyboard(): boolean {
	const [up, setUp] = useState(false);
	useEffect(() => {
		const visible = window.visualViewport;
		if (!visible) {
			return undefined;
		}
		let last = 0;
		const read = () => {
			const inset = keyboardInset(
				document.documentElement.clientHeight,
				visible.height,
				visible.scale,
			);
			if (inset === last) {
				return;
			}
			last = inset;
			// In one frame with the room it makes, or the tabs ride up over the keyboard before they go.
			flushSync(() => setUp(inset > 0));
			document.documentElement.style.setProperty(KEYBOARD_PROPERTY, `${inset}px`);
			if (inset > 0) {
				// Once the page has been laid out in the room that is left.
				requestAnimationFrame(showField);
			}
		};
		const followField = () => {
			if (last > 0) {
				requestAnimationFrame(showField);
			}
		};
		read();
		visible.addEventListener("resize", read);
		document.addEventListener("focusin", followField);
		return () => {
			document.removeEventListener("focusin", followField);
			visible.removeEventListener("resize", read);
			document.documentElement.style.removeProperty(KEYBOARD_PROPERTY);
		};
	}, []);
	return up;
}
