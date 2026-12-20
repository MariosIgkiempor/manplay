import { Lock } from "lucide-react";
import { type ReactNode, useState } from "react";
import type { HeaderMenuEntry } from "#/components/header-menu.tsx";
import {
	PrivateDialog,
	ScopeSwitch,
	type Shareable,
	ShareDialog,
} from "#/components/item-sharing.tsx";
import { useRefreshItems, useSharingOn } from "#/lib/queries.ts";
import { useItemSharing } from "#/lib/use-item-sharing.tsx";
import { usePhoneLayout } from "#/lib/use-phone-layout.ts";

/**
 * Shared / Private for one tag, playlist or smart playlist, in its page header. Switching asks
 * first: sharing shows it to everyone, making it private removes it for everyone else. Shown only
 * while this device is in a shared library.
 */
export function SharingControl({ item }: { item: Shareable | null }) {
	const sharing = useSharingOn();
	const refresh = useRefreshItems();
	const [asking, setAsking] = useState<"share" | "private" | null>(null);
	if (!sharing || !item) {
		return null;
	}
	return (
		<>
			<ScopeSwitch
				value={item.scope}
				onChange={(next) => setAsking(next === "shared" ? "share" : "private")}
			/>
			{asking === "share" && (
				<ShareDialog item={item} onClose={() => setAsking(null)} onDone={refresh} />
			)}
			{asking === "private" && (
				<PrivateDialog item={item} onClose={() => setAsking(null)} onDone={refresh} />
			)}
		</>
	);
}

/**
 * Who has the item a page is about, for its header. On a desktop the switch; on a phone, where
 * the header stays calm, a mark while it is private and a row for the page's `⋯`.
 */
export function usePageSharing(item: Shareable | null): {
	control: ReactNode;
	mark: ReactNode;
	entry: HeaderMenuEntry;
	dialogs: ReactNode;
} {
	const phone = usePhoneLayout();
	const sharing = useSharingOn();
	const { scopeEntry, dialogs } = useItemSharing();
	if (!phone) {
		return { control: <SharingControl item={item} />, mark: null, entry: null, dialogs: null };
	}
	if (!(sharing && item)) {
		return { control: null, mark: null, entry: null, dialogs: null };
	}
	return {
		control: null,
		mark: item.scope === "local" && (
			<span className="inline-flex items-center gap-1 [&_svg]:size-3">
				<Lock aria-hidden="true" className="inline" />
				Private
			</span>
		),
		entry: scopeEntry(item),
		dialogs,
	};
}
