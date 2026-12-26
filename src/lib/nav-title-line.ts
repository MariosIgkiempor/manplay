/** How far the way back and the bar's buttons reach in from the screen's sides, for `NAV_TITLE_LINE`. */
export const NAV_START = "--nav-start";
export const NAV_END = "--nav-end";

/**
 * The line of a screen's large title: the nav bar's own, between the way back and the bar's
 * buttons, so a screen's top is one row. A title of several lines goes on under the bar.
 */
export const NAV_TITLE_LINE =
	"min-h-11 pt-1 pl-[var(--nav-start,0rem)] pr-[calc(var(--nav-end,0px)+0.5rem)]";
