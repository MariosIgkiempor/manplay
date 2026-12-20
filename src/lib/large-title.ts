type Pixels = number;

/** The large title of what a phone's screen scrolls; null while it is being renamed. */
export const largeTitleIn = (scroller: Element): HTMLHeadingElement | null =>
	[...scroller.querySelectorAll("h1")].find((h1) => h1.textContent.trim() !== "") ?? null;

/**
 * Where `scroller` comes to rest from where it is: with its large title half under the bar, all the
 * way out or all the way in, whichever is nearer, as on an iPhone; else where it is.
 */
export function restingTop(scroller: HTMLElement): Pixels {
	const { scrollTop } = scroller;
	const title = largeTitleIn(scroller)?.getBoundingClientRect();
	// What scrolls starts under the bar, so its padding is as tall as the bar.
	const barFoot =
		scroller.getBoundingClientRect().top + Number.parseFloat(getComputedStyle(scroller).paddingTop);
	if (!title || title.top >= barFoot || title.bottom <= barFoot) {
		return scrollTop;
	}
	const hidden = Math.ceil(scrollTop + title.bottom - barFoot);
	const canHide = hidden <= scroller.scrollHeight - scroller.clientHeight;
	return canHide && scrollTop > hidden / 2 ? hidden : 0;
}
