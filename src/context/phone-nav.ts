import { createContext, useCallback, useContext } from "react";
import type { PhoneTab } from "#/lib/phone-tabs.ts";

/** What the phone's frame gives the page in it. Null outside the phone's frame. */
export interface PhoneNav {
	/** The tab its screens are in. */
	tab: PhoneTab;
	/** Where a page's header puts its round buttons, in the nav bar. */
	tools: HTMLElement | null;
	/** Where details put their header, over the sheet that holds the rest; null on a page. */
	header: HTMLElement | null;
	/** Goes back from a page whose subject is gone. */
	leavePage: () => Promise<void>;
	/** Shows a tab where it was left. */
	openTab: (tab: PhoneTab) => void;
}

export const PhoneNavContext = createContext<PhoneNav | null>(null);

export const usePhoneNav = () => useContext(PhoneNavContext);

/**
 * Leaves a page for what was deleted on it. A phone goes back, since the page must not stay on the
 * stack; a computer goes where `onComputer` takes it.
 */
export function useLeavePage(): (onComputer: () => Promise<void>) => Promise<void> {
	const phone = usePhoneNav();
	return useCallback((onComputer) => (phone ? phone.leavePage() : onComputer()), [phone]);
}
