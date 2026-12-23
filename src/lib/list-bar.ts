import { SCREEN_SCROLLER_ATTRIBUTE } from "#/lib/phone-navigator.ts";

/**
 * A control of a `ListBar` (its filter, its sort): words and an icon with no edge of their own,
 * the bar's first and last hanging past its sides so their words stand over the rows'.
 */
export const BAR_CONTROL =
	"touch-target flex h-8 shrink-0 items-center gap-1.5 rounded-md px-2.5 text-muted-foreground text-sm outline-none transition-colors first:-ml-2.5 last-of-type:-mr-2.5 hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/60 disabled:pointer-events-none disabled:opacity-50 aria-expanded:bg-muted aria-expanded:text-foreground max-sm:h-11 max-sm:min-w-11 max-sm:justify-center max-sm:last-of-type:-mr-3 [&_svg]:size-3.5 [&_svg]:shrink-0 max-sm:[&_svg]:size-4.5";

/** The word of a bar's control: read out but not shown where a narrow page needs the room. */
export const BAR_WORD = "sm:@max-[26rem]/bar:sr-only";

/** Marks a bar pinned over its list; what is pinned in the list then stands under it. */
export const LIST_BAR_ATTRIBUTE = "data-list-bar";

/** On what scrolls under a pinned bar: its room, for what is pinned below it and for a row's focus. */
export const LIST_BAR_ROOM = "has-[[data-list-bar]]:[--list-bar-room:var(--list-bar-height)]";

/** Puts a list scrolled away under its bar back at its start, where what a search found begins. */
export function showFromTop(bar: Element) {
	const before = bar.previousElementSibling;
	const parent = bar.parentElement;
	const scroller =
		bar.closest(`[${SCREEN_SCROLLER_ATTRIBUTE}]`) ?? bar.closest("[data-list-scroller]");
	if (!(parent && scroller)) {
		return;
	}
	// Where the bar is with nothing scrolled: after what comes before it.
	const start = before
		? before.getBoundingClientRect().bottom
		: parent.getBoundingClientRect().top + parent.clientTop;
	const top =
		scroller.getBoundingClientRect().top + parseFloat(getComputedStyle(scroller).paddingTop);
	const past = top - start;
	if (past > 0) {
		scroller.scrollTop -= past;
	}
}
