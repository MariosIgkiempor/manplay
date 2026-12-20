/** A still copy of a screen, for drawing it while something else is the page. */
export interface Picture {
	element: HTMLElement;
	/** Puts the copy's lists where they were; only possible once it is in the page. */
	scroll: () => void;
}

type Scrolled = () => void;

/** On the copy: it plays nothing and transitions nothing (`styles.css`). */
const PICTURE_ATTRIBUTE = "data-screen-picture";

const outside = (box: DOMRect, view: DOMRect) =>
	box.bottom <= view.top ||
	box.top >= view.bottom ||
	box.right <= view.left ||
	box.left >= view.right;

/** An empty box that takes the room `el` takes, for what is scrolled out of sight. */
function emptyBox(el: HTMLElement, box: DOMRect): HTMLElement {
	const copy = el.cloneNode(false) as HTMLElement;
	copy.style.height = `${box.height}px`;
	copy.style.minHeight = `${box.height}px`;
	copy.style.flexShrink = "0";
	return copy;
}

const holdsItsHeight = (el: HTMLElement) => !getComputedStyle(el).display.startsWith("inline");

function copyCanvas(canvas: HTMLCanvasElement): HTMLElement {
	const copy = canvas.cloneNode(false) as HTMLCanvasElement;
	if (canvas.width > 0 && canvas.height > 0) {
		copy.getContext("2d")?.drawImage(canvas, 0, 0);
	}
	return copy;
}

/** Copies `el` with what of it can be seen in `view`; `scrolled` collects what to scroll after. */
function copyInView(el: HTMLElement, view: DOMRect, scrolled: Scrolled[]): HTMLElement {
	if (el instanceof HTMLCanvasElement) {
		return copyCanvas(el);
	}
	const copy = el.cloneNode(false) as HTMLElement;
	// Both would reach past the copy: an id to a label, a radio's name to the group it is in.
	copy.removeAttribute("id");
	copy.removeAttribute("name");
	for (const child of el.childNodes) {
		if (!(child instanceof HTMLElement)) {
			copy.append(child.cloneNode(true));
			continue;
		}
		const box = child.getBoundingClientRect();
		const unseen = box.height > 0 && outside(box, view) && holdsItsHeight(child);
		copy.append(unseen ? emptyBox(child, box) : copyInView(child, view, scrolled));
	}
	const { scrollTop, scrollLeft } = el;
	if (scrollTop !== 0 || scrollLeft !== 0) {
		scrolled.push(() => {
			copy.scrollTop = scrollTop;
			copy.scrollLeft = scrollLeft;
		});
	}
	return copy;
}

/**
 * A picture of `screen` as it is drawn now. Only what is in view is copied, so a list a thousand
 * rows deep costs about as much as a short one; the rest keeps its room as empty boxes.
 */
export function pictureOf(screen: HTMLElement): Picture {
	const scrolled: Scrolled[] = [];
	const element = copyInView(screen, screen.getBoundingClientRect(), scrolled);
	element.setAttribute(PICTURE_ATTRIBUTE, "");
	element.setAttribute("aria-hidden", "true");
	element.inert = true;
	return {
		element,
		scroll: () => {
			for (const put of scrolled) {
				put();
			}
		},
	};
}
