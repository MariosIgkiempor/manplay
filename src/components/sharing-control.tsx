import { Lock, Users } from "lucide-react";
import type { ReactNode } from "react";
import type { HeaderMenuEntry } from "#/components/header-menu.tsx";
import type { Shareable } from "#/components/item-sharing.tsx";
import { useSharingOn } from "#/lib/queries.ts";
import { useItemSharing } from "#/lib/use-item-sharing.tsx";

/**
 * Who has the tag, playlist or smart playlist a page is about, while this device is in a shared
 * library: a `mark` for the header's figures, the row of its `⋯` that changes it, and the question
 * that asks first (render `dialogs` once). Sharing shows it to everyone; making it private removes
 * it for everyone else.
 */
export function usePageSharing(item: Shareable | null): {
	mark: ReactNode;
	entry: HeaderMenuEntry;
	dialogs: ReactNode;
} {
	const on = useSharingOn();
	const sharing = useItemSharing();
	if (!(on && item)) {
		return { mark: null, entry: null, dialogs: null };
	}
	const local = item.scope === "local";
	const Icon = local ? Lock : Users;
	return {
		mark: (
			<span className="inline-flex items-center gap-1.5 [&_svg]:size-3">
				<Icon aria-hidden="true" className="inline shrink-0" />
				{local ? "Private" : "Shared"}
			</span>
		),
		entry: sharing.scopeEntry(item),
		dialogs: sharing.dialogs,
	};
}
