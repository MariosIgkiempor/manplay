/**
 * How the sidebar shows: `open` beside the page; `folded` to its rail of icons; `peeking`, folded
 * with the whole of it slid out over the page; `leaving`, a peek on its way back.
 */
export type SidebarView = "open" | "folded" | "peeking" | "leaving";

/**
 * What changes how it shows: folded or unfolded by hand (which is remembered), a pointer resting on
 * the rail's edge, the peek let go of, and the peek having slid away.
 */
export type SidebarMove = "fold" | "unfold" | "peek" | "leave" | "gone";

/** Where each move leads; one with no place here changes nothing. */
const LEADS_TO: Record<SidebarView, Partial<Record<SidebarMove, SidebarView>>> = {
	open: { fold: "folded" },
	folded: { unfold: "open", peek: "peeking" },
	peeking: { unfold: "open", fold: "leaving", leave: "leaving" },
	leaving: { unfold: "open", gone: "folded" },
};

export const nextSidebarView = (view: SidebarView, move: SidebarMove): SidebarView =>
	LEADS_TO[view][move] ?? view;

/** Over the page, which keeps the room it has beside the rail. */
export const floats = (view: SidebarView) => view === "peeking" || view === "leaving";
