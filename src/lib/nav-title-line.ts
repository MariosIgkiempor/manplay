/** How far the way back and the bar's buttons reach in from the screen's sides, for `NAV_TITLE_LINE`. */
export const NAV_START = "--nav-start";
export const NAV_END = "--nav-end";
/** How far down the title starts: a bar's height where its buttons leave no room beside them. */
export const NAV_DROP = "--nav-drop";
/** The bar's buttons leave room for a title beside them while they are no wider than three of them. */
export const NAV_ROOM_FOR_TITLE_PX = 160;

/**
 * The line of a screen's large title: the nav bar's own, between the way back and the bar's
 * buttons and clear of the records behind them, so a screen's top is one row. A title of several lines goes on under the bar, and so does a
 * whole title where the bar has more buttons than leave room for one.
 */
export const NAV_TITLE_LINE =
	"mt-[var(--nav-drop,0rem)] min-h-11 pt-1 pl-[var(--nav-start,0rem)] pr-[calc(var(--nav-end,0px)+0.625rem)]";

/** Marks the nav bar's button a screen is come to for (Play), which keeps its own colours there. */
export const NAV_MAIN_ATTRIBUTE = "data-nav-main";
