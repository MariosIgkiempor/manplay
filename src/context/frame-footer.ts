import { createContext } from "react";

/**
 * Every form has the same three parts: its name on the frame's lip, its fields in the well, and
 * its footer (what the choice adds up to, then the buttons) on the frame below the well, the way
 * a `Dialog` holds its answers. A frame (`GrowPopup`, `GrowCard`, `FrameSection`, the side panel)
 * offers a place under its well; a `FormFooter` anywhere inside the content goes there, so the
 * buttons stay put while the well scrolls.
 */
export const FrameFooterContext = createContext<HTMLElement | null>(null);
