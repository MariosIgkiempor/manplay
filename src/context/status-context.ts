import { createContext } from "react";

/** Where autosaving forms put "Saving…" and "Saved" in the status bar. */
export const SaveSlotContext = createContext<HTMLElement | null>(null);
