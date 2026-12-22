/**
 * The sides content keeps inside a screen's well (a notice, a toolbar, a padded grid), so it lines
 * up with the header's title and the rows of its groups: 1.25rem, or 1rem on a phone.
 */
export const PAGE_SIDES = "px-4 sm:px-5";
/**
 * A header's start on its frame: where the well's content starts, past the bezel and the well's
 * edge, so a page's title stands over its rows.
 */
export const HEADER_START = "sm:pl-[calc(1.25rem+var(--spacing-bezel)+1px)]";
/** Padding round content in a well that is not rows: a grid of covers, a form, a notice. */
export const PAGE_BODY = `${PAGE_SIDES} pt-5 pb-8`;
/** A small mark before a header's title (a service's logo), the size of the sidebar's marks. */
export const PAGE_ART = "size-6 shrink-0 rounded-md";

/**
 * A screen's frame, set into the window's canvas: the page, and the Files page's second pane. Its
 * top holds the header; one well (`SCREEN_WELL`) is inset into it on the sides and the bottom.
 */
export const SCREEN_FRAME = "rounded-[14px] border border-foreground/10 bg-frame";
/** A frame's corners, for what stands on the canvas without the frame's ground (the grid editor). */
export const FRAME_CORNERS = "rounded-[14px]";
/**
 * A screen's one well: a step lighter than the frame, a hairline edge and a faint shadow under it
 * so it reads as set in. Content runs to its edges.
 */
export const SCREEN_WELL =
	"rounded-lg border border-hairline bg-well shadow-[0_1px_2px_0_oklch(0_0_0/10%)]";

/** Rows split by hairlines, inside a well. */
export const ROWS = "divide-y divide-hairline";
/** A row in a well under the pointer. */
export const ROW_HOVER = "hover:bg-muted/50";
/** A chosen row in a well (a selected song, a checked value). */
export const ROW_CHOSEN = "bg-primary/10";
/** The rule down the start of a row that is playing, chosen or open beside the list. */
export const ROW_RULE = "shadow-[inset_2px_0_0_0_var(--primary)]";
/**
 * A box of choices inside a form (a list of checkboxes, a summary of what is chosen): edged like
 * a text field, not a card, since it sits in a group's rows.
 */
export const INSET_BOX = "rounded-lg border border-input bg-background/50";

/**
 * The inset surface inside a card that floats over the page (a popup, a dialog, the detail card):
 * a step lighter than its frame, a hairline edge, and a faint shadow under it. Pages use
 * `SCREEN_WELL` through `Screen`, never this.
 */
export const WELL =
	"rounded-xl border border-hairline bg-well shadow-[0_1px_2px_0_oklch(0_0_0/30%)]";

/** The dimmed window behind a dialog, fading in as it opens. */
export const DIALOG_BACKDROP =
	"absolute inset-0 animate-in bg-canvas/70 backdrop-blur-sm fade-in-0 duration-150 motion-reduce:animate-none";
/**
 * A dialog's own frame: a touch brighter edge than a page's, rising slightly as it opens. It
 * transitions nothing: `motion-pop` would time every property, so a change of place or size
 * would slide instead of landing.
 */
export const DIALOG_FRAME =
	"relative animate-in rounded-2xl border border-foreground/10 bg-background shadow-2xl fade-in-0 zoom-in-[0.9] motion-pop transition-none motion-reduce:animate-none";

/**
 * The player bar's columns: the sidebar's width on the left for the song, the rest for the
 * transport, lined up with the page above. One above the other in a window as narrow as a phone.
 */
export const DECK_COLUMNS =
	"grid sm:grid-cols-[max(var(--sidebar-width,15rem),13rem)_minmax(0,1fr)]";
/**
 * The grid editor's columns: its controls, then the waveform. It sits beside the sidebar, so the
 * controls keep a width of their own.
 */
export const DECK_EDITOR_COLUMNS = "grid sm:grid-cols-[13rem_minmax(0,1fr)]";

/** The id of the place in the status bar where the sidebar puts its fold button. */
export const SIDEBAR_TOGGLE_SLOT = "sidebar-toggle-slot";

/**
 * The frame of a card that floats over the page (`GrowPopup`, the shortcut sheet): a thin lip on
 * a solid ground, since it lies over other things, lifted by a deep shadow. Its content sits in a
 * `WELL` inside it.
 */
export const FLOATING_FRAME =
	"rounded-2xl border border-hairline bg-[color-mix(in_oklab,var(--foreground)_2%,var(--background))] p-1 text-foreground shadow-2xl outline-none";

/**
 * A cover's name in a grid: under a finger the gap over it and the lines under it open the cover's
 * page too. The block of text it is in is `relative`.
 */
export const TILE_NAME =
	"block max-w-full pointer-coarse:after:absolute pointer-coarse:after:inset-x-0 pointer-coarse:after:-top-2 pointer-coarse:after:bottom-0";

/** Buttons among settings on a phone: as tall as a finger needs, in the text's size. */
export const PHONE_CONTROLS =
	"max-sm:[&_[data-slot=button]]:min-h-11 max-sm:[&_[data-slot=button]]:min-w-11 max-sm:[&_[data-slot=button]]:text-sm";
