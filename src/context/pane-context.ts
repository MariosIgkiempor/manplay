import { createContext } from "react";
import type { Pane } from "#/lib/key-routing.ts";

/** The pane components render in: the page's, or the side panel's (and a detail card's). */
export const PaneContext = createContext<Pane>("main");
