import type { CSSProperties } from "react";

/**
 * The look of the decks' keys and pads, shared by the performance decks and the grid editor:
 * keys framed in groups like the app's segmented buttons, one way of being lit (the accent), and
 * hot cue pads in their cue's colour.
 */

/** Keys that belong together, framed as one, as `ButtonGroup` in `property-row.tsx` frames them. */
export const KEY_GROUP =
	"flex min-w-0 shrink-0 items-center gap-0.5 rounded-lg border border-input p-0.5 dark:bg-input/30";

/** A key in a `KEY_GROUP`, without its size: quiet until hovered, squashed when pressed. */
export const KEY =
	"flex select-none items-center justify-center gap-1 whitespace-nowrap rounded-md text-muted-foreground press-squash outline-none hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/60 disabled:pointer-events-none disabled:opacity-40";

/** A key that stays on (`aria-pressed`) lights in the accent, and pops as it lights. */
export const LIT =
	"lights-up aria-pressed:bg-primary/15 aria-pressed:text-primary-ink aria-pressed:hover:bg-primary/20";

/** Every hot cue pad's shape. */
export const PAD =
	"flex h-8.5 pointer-coarse:h-12 min-w-0 select-none items-center rounded-lg press-squash";
/** A pad with no cue on it: dashed and quiet, brighter under the pointer. */
export const PAD_EMPTY =
	"border border-foreground/15 border-dashed text-muted-foreground hover:border-foreground/40 hover:bg-foreground/5 hover:text-foreground";

/**
 * A set pad's ground: the card tinted with its cue's colour and edged in it. Mixed in oklab, which
 * keeps the cue's hue; oklch would swing it round toward the card's.
 */
export function padTint(color: string): CSSProperties {
	return {
		background: `color-mix(in oklab, ${color} 28%, var(--card))`,
		boxShadow: `inset 0 0 0 1px color-mix(in oklab, ${color} 70%, transparent), inset 0 2px 0 0 ${color}`,
	};
}
