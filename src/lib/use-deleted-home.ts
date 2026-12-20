import type { PhoneTab } from "#/lib/phone-tabs.ts";
import { usePhoneLayout } from "#/lib/use-phone-layout.ts";

/** Where to go when the open page's thing is deleted: its tab's list on a phone, else the Library. */
export function useDeletedHome(tab: Extract<PhoneTab, "playlists" | "tags">) {
	const list = tab === "playlists" ? "/playlists" : "/tags";
	return usePhoneLayout() ? list : "/";
}
