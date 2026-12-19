import { createContext, useContext } from "react";

/**
 * The phone's nav bar, above the page: where a page's header puts its round buttons (`tools`) and
 * the small copy of its title that shows once the large one has scrolled away (`title`). Null
 * outside the phone's frame.
 */
export interface PhoneNavSlots {
	tools: HTMLElement | null;
	title: HTMLElement | null;
}

export const PhoneNavContext = createContext<PhoneNavSlots | null>(null);

export const usePhoneNav = () => useContext(PhoneNavContext);
